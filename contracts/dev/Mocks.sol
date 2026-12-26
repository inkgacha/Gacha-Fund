// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

// Local stand-ins for USDC and Hookit. For tests and `npm run local` only, never for a real chain.

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Hop} from "../interfaces/IHookit.sol";

contract MockUSDC is ERC20("USD Coin (local)", "USDC") {
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract MockCoin is ERC20 {
    constructor(string memory n, string memory s, address to) ERC20(n, s) {
        _mint(to, 1_000_000_000e18);
    }
}

/// @dev Factory, fee escrow and router in one, at a fixed price: 1 ETH = 3,000 USDC = 100M coins.
contract MockHookit {
    IERC20 public immutable usdc;
    mapping(address => uint256) public tokenLaunchId;
    mapping(address => uint256) public owed;
    address public creator;
    uint256 public launches;

    constructor(IERC20 usdc_) {
        usdc = usdc_;
    }

    receive() external payable {}

    function launch(string calldata n, string calldata s) external payable returns (uint256 id, address token, bytes32 pool) {
        id = ++launches;
        token = address(new MockCoin(n, s, address(this)));
        tokenLaunchId[token] = id;
        creator = msg.sender;
        pool = keccak256(abi.encode(token));
        if (msg.value > 0.001 ether) {
            // Fee 0.001, half of the rest is a launch buy, half comes back as change.
            uint256 rest = (msg.value - 0.001 ether) / 2;
            IERC20(token).transfer(msg.sender, rest * 1e8);
            (bool ok,) = msg.sender.call{value: rest}("");
            require(ok);
        }
    }

    /// @dev Pretend swap volume that earned the creator `msg.value`.
    function earn() external payable {
        owed[creator] += msg.value;
    }

    function balanceOf(address account, address currency) external view returns (uint256) {
        return currency == address(0) ? owed[account] : 0;
    }

    function claimAll(address[] calldata) external {
        uint256 amount = owed[msg.sender];
        owed[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok);
    }

    function quoteExactIn(address currencyIn, address, uint256 amountIn, Hop[] calldata, address, uint256)
        public
        pure
        returns (uint256)
    {
        return currencyIn == address(0) ? amountIn * 1e8 : amountIn * 1e20 / 3000;
    }

    function swapExactIn(
        address currencyIn,
        address currencyOut,
        uint256 amountIn,
        uint256 minOut,
        Hop[] calldata hops,
        address recipient,
        address hint,
        uint256 deadline
    ) external payable returns (uint256 out) {
        require(hops[hops.length - 1].id == tokenLaunchId[currencyOut], "hop");
        require(block.timestamp <= deadline, "deadline");
        if (currencyIn == address(0)) require(msg.value == amountIn, "value");
        else IERC20(currencyIn).transferFrom(msg.sender, address(this), amountIn);
        out = quoteExactIn(currencyIn, currencyOut, amountIn, hops, hint, deadline);
        require(out >= minOut, "minOut");
        IERC20(currencyOut).transfer(recipient, out);
    }
}

interface IConsumer {
    function randomNumberCallback(uint256 requestId, uint256[] memory randomNumbers) external;
}

contract MockRNG {
    address public immutable machine;
    uint256 public last;

    constructor(address m) {
        machine = m;
    }

    function requestRandomNumbers(uint256) external returns (uint256) {
        return ++last;
    }

    function send(uint256 id, uint256 value) external {
        uint256[] memory n = new uint256[](1);
        n[0] = value;
        IConsumer(machine).randomNumberCallback(id, n);
    }
}

/// @dev Refuses transfers made for someone else, like a collection with a strict transfer validator.
contract MockNFT is ERC721 {
    constructor() ERC721("Test Squad", "TEST") {}

    function mint(address to, uint256 id) external {
        _mint(to, id);
    }

    function _update(address to, uint256 id, address auth) internal override returns (address from) {
        from = super._update(to, id, auth);
        require(from == address(0) || msg.sender == from, "operator refused");
    }
}
