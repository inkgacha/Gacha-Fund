// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721Receiver} from "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {ISlab} from "@slabcash/interfaces/ISlab.sol";
import {ISlabMachine} from "@slabcash/interfaces/ISlabMachine.sol";

interface IGridForVault {
    function gridConfig(uint256 gridId)
        external
        view
        returns (address creator, uint64 createdAt, uint16 totalSeats, uint16 taxRateBps, address taxToken, address yieldToken);
    function holderSeatCount(uint256 gridId, address holder) external view returns (uint256);
    function withdrawTaxRevenue(uint256 gridId) external;
    function claimFees(uint256[] calldata gridIds) external returns (uint256);
}

interface IMachineForVault is ISlabMachine {
    function buybackOffers(uint256 tokenId) external view returns (uint256 expiry, uint256 value);
    function pendingRequests(uint256 requestId)
        external
        view
        returns (address creator, uint256 slabCount, bool complete, address recipient, uint256 id);
    function sellBack(uint256[] calldata tokenIds) external returns (uint256);
}

/// @title GachaVault
/// @notice The middle of InkGacha. Seat tax collects here as one pot. When the pot covers a pack,
///         anyone can `pull()`. The card lands here, seat holders can buy it at a price that falls
///         over the grace period, and after that anyone can sell it back to the machine. Every USDC
///         that a card brings in is set aside for buying and burning the coin.
///
///         The rules and the price formula follow the vault behind gacha.fund. The differences are
///         listed in the README.
contract GachaVault is Ownable2Step, ReentrancyGuard, IERC721Receiver {
    using SafeERC20 for IERC20;

    uint256 private constant BPS = 10_000;
    uint256 public constant MACHINE_DELAY = 2 days;
    uint256 public constant MIN_GRACE = 1 hours;

    IERC20 public immutable usdc;
    IGridForVault public immutable grid;
    uint256 public immutable gridId;

    address public burner;
    IMachineForVault public slabMachine;
    IMachineForVault public nextMachine;
    uint256 public nextMachineAt;

    uint256 public sellbackGracePeriod = 12 hours;
    /// @notice USDC from cards, reserved for buy and burn. Not part of the pot.
    uint256 public totalBuybackAmount;
    uint256 public lastRequestId;

    event SlabPullStarted(uint256 requestId);
    event SlabPurchased(uint256 indexed tokenId, address indexed buyer, uint256 price);
    event SlabSoldBack(uint256 indexed tokenId, uint256 usdcReceived);
    event TaxDeposit(uint256 gridId, uint256 amount);
    event BuybackReleased(uint256 usdcAmount, uint256 ethAmount);
    event SlabMachineProposed(address machine, uint256 activeFrom);
    event SlabMachineUpdated(address machine);
    event SellbackGracePeriodUpdated(uint256 gracePeriod);

    error NotSeatHolder();
    error InsufficientBalance();
    error SlabInvalid(uint256 tokenId);
    error SlabMachineUnavailable();
    error SlabInventoryNonEmpty();
    error PullPending();
    error Unauthorized();
    error TooEarly();
    error BadValue();

    constructor(IERC20 usdc_, IGridForVault grid_, uint256 gridId_, address machine_, address owner_) Ownable(owner_) {
        usdc = usdc_;
        grid = grid_;
        gridId = gridId_;
        slabMachine = IMachineForVault(machine_);
        emit SlabMachineUpdated(machine_);
    }

    /// @dev The grid pays the ETH yield of unsold seats to the grid's creator, which is this vault.
    receive() external payable {}

    // --------------------------------------------------------------------- pot

    /// @notice USDC that can be spent on packs.
    function availableUsdc() public view returns (uint256) {
        return usdc.balanceOf(address(this)) - totalBuybackAmount;
    }

    /// @notice Move collected seat tax from the grid into the pot.
    function claimTaxes() external nonReentrant {
        grid.withdrawTaxRevenue(gridId);
    }

    /// @notice Buy one pack with the pot. Anyone can call this as soon as the pot covers it.
    function pull() external nonReentrant returns (uint256 requestId) {
        // Reverts when no tax is waiting, which is fine if the pot already has enough.
        try grid.withdrawTaxRevenue(gridId) {} catch {}

        IMachineForVault machine = slabMachine;
        if (machine.isClosed() || machine.isShutdown()) revert SlabMachineUnavailable();
        uint256 price = machine.machineConfig().usdcPullPrice;
        if (availableUsdc() < price) revert InsufficientBalance();

        usdc.forceApprove(address(machine), price);
        requestId = machine.pull(1, address(this));
        lastRequestId = requestId;
        emit SlabPullStarted(requestId);
    }

    /// @dev Called by the grid when it pays tax or seat-sale shares into this vault.
    function notifyDeposit(uint256 gridId_, uint256 amount) external {
        if (msg.sender != address(grid)) revert Unauthorized();
        emit TaxDeposit(gridId_, amount);
    }

    // ------------------------------------------------------------------- cards

    /// @notice What `seatHolder` would pay for a card now.
    /// @dev    full price = buyback offer / buyback percentage
    ///         discount   = spread * time held / grace period + spread * seats / all seats, at most
    ///         the spread (100% - buyback percentage). So the price never goes below the buyback offer
    ///         (one unit of rounding aside).
    function quote(uint256 tokenId, address seatHolder) public view returns (uint256 price) {
        IMachineForVault machine = slabMachine;
        if (machine.slabs().ownerOf(tokenId) != address(this)) revert SlabInvalid(tokenId);
        uint256 seats = grid.holderSeatCount(gridId, seatHolder);
        if (seats == 0) revert NotSeatHolder();
        (,, uint16 totalSeats,,,) = grid.gridConfig(gridId);

        ISlabMachine.MachineConfig memory config = machine.machineConfig();
        (uint256 expiry, uint256 offer) = machine.buybackOffers(tokenId);
        if (offer == 0) revert SlabInvalid(tokenId);
        if (block.timestamp >= expiry) return offer;

        uint256 spread = (100 - config.buybackPercentage) * 100;
        uint256 held = _timeHeld(expiry, config.buybackExpiry);
        uint256 discount = spread * held / sellbackGracePeriod + spread * seats / totalSeats;
        if (discount > spread) discount = spread;
        price = (offer * 100 / config.buybackPercentage) * (BPS - discount) / BPS;
    }

    /// @notice Buy a card from the vault. Seat holders only.
    function buy(uint256 tokenId) external nonReentrant {
        uint256 price = quote(tokenId, msg.sender);
        totalBuybackAmount += price;
        usdc.safeTransferFrom(msg.sender, address(this), price);
        slabMachine.slabs().safeTransferFrom(address(this), msg.sender, tokenId);
        emit SlabPurchased(tokenId, msg.sender, price);
    }

    /// @notice Sell unbought cards back to the machine. Anyone can call this between the end of the
    ///         grace period and the end of the machine's offer.
    function sellback(uint256[] calldata tokenIds) external nonReentrant returns (uint256 received) {
        IMachineForVault machine = slabMachine;
        ISlab slabs = machine.slabs();
        uint256 offerLength = machine.machineConfig().buybackExpiry;
        for (uint256 i; i < tokenIds.length; ++i) {
            uint256 tokenId = tokenIds[i];
            (uint256 expiry, uint256 offer) = machine.buybackOffers(tokenId);
            if (
                slabs.ownerOf(tokenId) != address(this) || offer == 0 || block.timestamp >= expiry
                    || _timeHeld(expiry, offerLength) < sellbackGracePeriod
            ) revert SlabInvalid(tokenId);
            slabs.approve(address(machine), tokenId);
            emit SlabSoldBack(tokenId, offer);
        }
        uint256 before = usdc.balanceOf(address(this));
        machine.sellBack(tokenIds);
        received = usdc.balanceOf(address(this)) - before;
        totalBuybackAmount += received;
    }

    /// @notice Give a card to the vault.
    function deposit(uint256 tokenId) external nonReentrant {
        slabMachine.slabs().safeTransferFrom(msg.sender, address(this), tokenId);
    }

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    function _timeHeld(uint256 expiry, uint256 offerLength) private view returns (uint256) {
        uint256 start = expiry > offerLength ? expiry - offerLength : 0;
        return block.timestamp > start ? block.timestamp - start : 0;
    }

    // -------------------------------------------------------------------- burn

    /// @notice Hand all card money, and the ETH yield of unsold seats, to the burner.
    /// @dev    The burner can only swap it for the coin and send that to the dead address.
    function releaseBuyback() external nonReentrant returns (uint256 usdcAmount, uint256 ethAmount) {
        if (msg.sender != burner) revert Unauthorized();
        uint256[] memory ids = new uint256[](1);
        ids[0] = gridId;
        try grid.claimFees(ids) {} catch {}

        usdcAmount = totalBuybackAmount;
        totalBuybackAmount = 0;
        if (usdcAmount > 0) usdc.safeTransfer(burner, usdcAmount);
        ethAmount = address(this).balance;
        if (ethAmount > 0) {
            (bool ok,) = burner.call{value: ethAmount}("");
            require(ok);
        }
        emit BuybackReleased(usdcAmount, ethAmount);
    }

    // ------------------------------------------------------------------- owner

    /// @notice Set once, right after deployment.
    function setBurner(address burner_) external onlyOwner {
        if (burner != address(0) || burner_ == address(0)) revert BadValue();
        burner = burner_;
    }

    function setSellbackGracePeriod(uint256 gracePeriod) external onlyOwner {
        // At most half the life of the machine's offer, so there is always time left to sell back.
        if (gracePeriod < MIN_GRACE || gracePeriod * 2 > slabMachine.machineConfig().buybackExpiry) revert BadValue();
        sellbackGracePeriod = gracePeriod;
        emit SellbackGracePeriodUpdated(gracePeriod);
    }

    /// @notice Announce a new card machine. It can be switched on two days later.
    function proposeSlabMachine(address machine) external onlyOwner {
        if (machine == address(0)) revert BadValue();
        nextMachine = IMachineForVault(machine);
        nextMachineAt = block.timestamp + MACHINE_DELAY;
        emit SlabMachineProposed(machine, nextMachineAt);
    }

    function acceptSlabMachine() external onlyOwner {
        if (address(nextMachine) == address(0) || block.timestamp < nextMachineAt) revert TooEarly();
        if (slabMachine.slabs().balanceOf(address(this)) != 0) revert SlabInventoryNonEmpty();
        if (lastRequestId != 0) {
            (,, bool complete,,) = slabMachine.pendingRequests(lastRequestId);
            if (!complete) revert PullPending();
        }
        slabMachine = nextMachine;
        nextMachine = IMachineForVault(address(0));
        lastRequestId = 0;
        emit SlabMachineUpdated(address(slabMachine));
    }
}
