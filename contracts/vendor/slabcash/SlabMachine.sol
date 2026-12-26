// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from '@openzeppelin/contracts/access/Ownable.sol';
import {IERC20} from '@openzeppelin/contracts/token/ERC20/IERC20.sol';
import {ReentrancyGuard} from '@openzeppelin/contracts/utils/ReentrancyGuard.sol';
import {EnumerableSet} from '@openzeppelin/contracts/utils/structs/EnumerableSet.sol';

import {SlabRarity} from '@slabcash/SlabRarity.sol';

import {IRandomNumberGenerator} from '@slabcash/interfaces/IRandomNumberGenerator.sol';
import {IRarityCalculator} from '@slabcash/interfaces/IRarityCalculator.sol';
import {ISlab} from '@slabcash/interfaces/ISlab.sol';
import {ISlabMachine} from '@slabcash/interfaces/ISlabMachine.sol';

/**
 * This contract holds {Slab} ERC721 tokens and then allows users to "pull" a random Slab
 * from the machine. This costs a flat USDC price.
 *
 * The randomisation element is performed by Chainlink VRF, which then returns provenly random
 * seeds that determine the rarity and subsequent {Slab} tokenId that is sent to the caller.
 */
contract SlabMachine is ISlabMachine, Ownable, ReentrancyGuard {
    using EnumerableSet for EnumerableSet.UintSet;

    /// The USDC token that will be used to buy and sell Slabs
    IERC20 public immutable usdc;

    /// The rarity calculator contract
    IRarityCalculator public rarityCalculator;

    /// The {Slab} contract address
    ISlab public immutable slabs;

    /// The Random Number Generator contract
    IRandomNumberGenerator public randomNumberGenerator;

    /// Holds details about the machine configuration
    MachineConfig internal _machineConfig;

    /// Stores the state of the machine. The machine starts in a closed state.
    bool public isShutdown;
    bool public isClosed = true;

    /// Stores a mapping between the requestId (returned when a request is made), and the
    /// request that was actioned.
    mapping(uint _requestId => MachineRequest _request) public pendingRequests;

    /// Maps our {Slab} tokenId to the data it was deposited with
    mapping(uint _tokenId => SlabDeposit _slab) public slab;

    /// Maps the tokenIds held in each rarity
    mapping(SlabRarity _rarity => EnumerableSet.UintSet) internal _rarityTokens;

    /// Maps valid buyback offers to the tokenId and the expiry timestamp of the offer
    mapping(uint _tokenId => BuybackOffer _offer) public buybackOffers;

    /**
     * Initializes our {SlabMachine} with the required information.
     *
     * @param _slabs The {Slab} ERC721 contract address
     * @param _usdc The {USDC} token contract address
     * @param _rarityCalculator The rarity calculator contract address
     */
    constructor(address _slabs, address _usdc, address _rarityCalculator, MachineConfig memory __machineConfig)
        Ownable(msg.sender)
    {
        require(_slabs != address(0), 'Invalid slabs address');
        require(_usdc != address(0), 'Invalid USDC address');
        require(_rarityCalculator != address(0), 'Invalid rarity calculator');

        // Register the contract addresses
        slabs = ISlab(_slabs);
        usdc = IERC20(_usdc);
        rarityCalculator = IRarityCalculator(_rarityCalculator);

        // Set our default machine configuration
        _machineConfig = __machineConfig;

        emit SlabMachineInitialized();
    }

    /**
     * Allows tokens to be added into the Slab Machine at any time. This can only be done when
     * the machine is not shutdown.
     *
     * @param _slabs Slabs that are being deposited into the machine
     */
    function deposit(SlabDeposit[] calldata _slabs) public onlyOwner notShutdown {
        // Cache the Slab value and the tokenId specifically
        SlabDeposit memory _slab;
        uint _tokenId;

        // Iterate through all the slabs
        uint slabsLength = _slabs.length;
        for (uint i; i < slabsLength; ++i) {
            // Store our cached Slab from the loop
            _slab = _slabs[i];
            _tokenId = _slab.tokenId;

            // Take the Slab from the caller
            slabs.transferFrom(msg.sender, address(this), _tokenId);

            // Assign the slab to our mapping against the tokenId
            slab[_tokenId] = _slab;

            // Add the slab to our rarity enumerable
            _rarityTokens[_slab.rarity].add(_tokenId);

            // Emit our tracking events
            emit SlabDeposited(_tokenId, _slab.value, _slab.rarity);
            emit StockUpdated(_slab.rarity, _rarityTokens[_slab.rarity].length());
        }
    }

    /**
     * Allows the SlabDeposit to be updated to allow for the price of a slab to be updated over time.
     *
     * @param _tokenIds The tokenIds to be updated
     * @param _values The new values for the slabs
     */
    function updateSlabValues(uint[] calldata _tokenIds, uint[] calldata _values) public onlyOwner {
        // Iterate through the specified tokenIds
        uint slabsLength = _tokenIds.length;
        for (uint i; i < slabsLength; ++i) {
            // Update the Slab value against the tokenId
            slab[_tokenIds[i]].value = _values[i];

            // Emit our tracking event
            emit SlabValueUpdated(_tokenIds[i], _values[i]);
        }
    }

    /**
     * Allows a user to pull a Slab from the machine.
     *
     * @param _amount The number of slabs to pull
     *
     * @return requestId_ The RNG VRF request created
     */
    function pull(uint _amount) public nonReentrant isActive returns (uint requestId_) {
        return _pull(_amount, msg.sender);
    }

    /**
     * Allows a user to pull a Slab from the machine on behalf of another address.
     *
     * @param _amount The number of slabs to pull
     * @param _recipient The recipient of the Slab
     *
     * @return requestId_ The RNG VRF request created
     */
    function pull(uint _amount, address _recipient) public nonReentrant isActive returns (uint requestId_) {
        return _pull(_amount, _recipient);
    }

    /**
     * Internally handle the validation and execution of a pull request.
     *
     * @param _amount The number of slabs to pull
     * @param _recipient The recipient of the Slab
     *
     * @return requestId_ The RNG request created
     */
    function _pull(uint _amount, address _recipient) internal returns (uint requestId_) {
        // Validate the amount of slabs pulled
        if (_amount == 0 || _amount > _machineConfig.maxPulls) {
            revert InvalidPullCount(_amount, _machineConfig.maxPulls);
        }

        // Take payment for the pull
        bool success = usdc.transferFrom(msg.sender, address(this), _amount * _machineConfig.usdcPullPrice);
        if (!success) {
            revert PaymentFailed();
        }

        // Request the random numbers from the RNG contract
        requestId_ = randomNumberGenerator.requestRandomNumbers(_amount);

        // Map our request to the sender
        pendingRequests[requestId_] = MachineRequest({
            // General
            creator: msg.sender,
            slabs: _amount,
            // Completion state
            complete: false,
            recipient: _recipient,
            requestId: 0
        });

        emit SlabPullRequested(msg.sender, requestId_, pendingRequests[requestId_]);
    }

    /**
     * Once Chainlink has generated our random numbers, we will receive a callback to `fulfillRandomWords`
     * with the generated data. This function then determines the Slabs that will be sent to the caller.
     *
     * @param _requestId The requestId that generated
     * @param _randomNumber The random number generated
     */
    function randomNumberCallback(uint _requestId, uint[] memory _randomNumber) public override {
        // Ensure this is called by the correct RNG contract
        if (msg.sender != address(randomNumberGenerator)) {
            revert InvalidSender(msg.sender, address(randomNumberGenerator));
        }

        // Load our request
        MachineRequest storage request = pendingRequests[_requestId];

        // Validate that this request exists
        if (request.complete || request.creator == address(0)) {
            revert InvalidRequest(_requestId);
        }

        // Mark the pending request as completed
        request.complete = true;

        // Store the requestId that generated our pulls
        request.requestId = _requestId;

        // Build up the pull value for each player
        for (uint i; i < request.slabs; ++i) {
            // From our first randomWord we need to determine the rarity of the card
            SlabRarity rarity = _determineRarity(_randomNumber[i]);

            // Emit an event notification to notify of stock levels for monitoring purposes
            uint remainingRarityTokens = _rarityTokens[rarity].length();

            // If no cards are remaining for the rarity, then we need to exit to prevent the
            // response from reverting.
            if (remainingRarityTokens == 0) {
                // Refund the user for the pull
                bool success = usdc.transfer(request.creator, _machineConfig.usdcPullPrice);
                if (!success) {
                    revert PaymentFailed();
                }

                // Emit an event notification to notify of the failure
                emit SlabPullFailed(rarity, request.creator);
                continue;
            }

            // Transform the result to a number between 0 >= x < balance of slabs in machine
            uint tokenIndex = _randomNumber[i] % remainingRarityTokens;
            uint tokenId = _rarityTokens[rarity].at(tokenIndex);

            // Reduce the number of slabs at the set rarity from the machine
            _rarityTokens[rarity].remove(tokenId);

            // Transfer the Slab to the recipient
            slabs.transferFrom(address(this), request.recipient, tokenId);

            // Create our BuyBack offer
            buybackOffers[tokenId] =
                BuybackOffer({expiry: block.timestamp + _machineConfig.buybackExpiry, value: _sellBackQuote(tokenId)});

            // Emit our tracking event
            emit SlabPulled(request.recipient, _requestId, tokenId, slab[tokenId].value, rarity);
            emit StockUpdated(rarity, remainingRarityTokens - 1);
        }
    }

    /**
     * Allows the user the ability to sell back their token to the machine. The buyback value
     * is determined by offering a percentage of the listed value of the token.
     *
     * @param _tokenId The tokenId being sold back
     *
     * @return buybackAmount_ The buyback amount
     */
    function sellBack(uint _tokenId) public nonReentrant isActive returns (uint buybackAmount_) {
        // Confirm that the specified tokenId is part of the machine and get the buyback value
        buybackAmount_ = sellBackQuote(_tokenId);
        if (buybackAmount_ == 0 || slabs.ownerOf(_tokenId) != msg.sender) {
            revert SellBackNotEligible(_tokenId);
        }

        // Ensure that we have sufficient USDC held in the machine to process the refund
        if (usdc.balanceOf(address(this)) < buybackAmount_) {
            revert InsufficientUSDCLiquidity();
        }

        // Take the Slab back from the user as this shows they are approved to make this call. We
        // transfer the slab back to this machine to be included again.
        slabs.transferFrom(msg.sender, address(this), _tokenId);

        // Transfer the USDC to the user
        bool success = usdc.transfer(msg.sender, buybackAmount_);
        if (!success) {
            revert PaymentFailed();
        }

        // Increase the number of slabs at the set rarity from the machine
        SlabRarity rarity = slab[_tokenId].rarity;
        _rarityTokens[rarity].add(_tokenId);

        emit SlabBoughtBack(msg.sender, _tokenId, buybackAmount_, rarity);
        emit StockUpdated(rarity, _rarityTokens[rarity].length());
    }

    /**
     * Allows the user the ability to sell back multiple tokens to the machine.
     *
     * @param _tokenIds The tokenIds being sold back
     *
     * @return buybackAmount_ The total buyback amount
     */
    function sellBack(uint[] calldata _tokenIds) public nonReentrant isActive returns (uint buybackAmount_) {
        uint tokenId;
        for (uint i; i < _tokenIds.length; ++i) {
            // Store our cached tokenId
            tokenId = _tokenIds[i];

            // Confirm that the specified tokenId is part of the machine and get the buyback value
            uint buybackAmount = sellBackQuote(tokenId);
            if (buybackAmount == 0 || slabs.ownerOf(tokenId) != msg.sender) {
                revert SellBackNotEligible(tokenId);
            }

            // Take the Slab back from the user as this shows they are approved to make this call. We
            // transfer the slab back to this machine to be included again.
            slabs.transferFrom(msg.sender, address(this), tokenId);

            // Add the buyback amount to our total
            buybackAmount_ += buybackAmount;

            // Increase the number of slabs at the set rarity from the machine
            SlabRarity rarity = slab[tokenId].rarity;
            _rarityTokens[rarity].add(tokenId);

            // Remove the buyback offer from the tokenId. This would be overwritten if the token was pulled
            // again, but this will keep the codebase logic cleaner.
            delete buybackOffers[tokenId];

            emit SlabBoughtBack(msg.sender, tokenId, buybackAmount, rarity);
            emit StockUpdated(rarity, _rarityTokens[rarity].length());
        }

        // Transfer the USDC to the user
        bool success = usdc.transfer(msg.sender, buybackAmount_);
        if (!success) {
            revert PaymentFailed();
        }
    }

    /**
     * Returns the buyback quote for a token. If the token is not found or the quote has expired, then
     * a zero value will be returned.
     *
     * @param _tokenId The Slab tokenId
     *
     * @return value_ The USDC amount the token is offered
     */
    function sellBackQuote(uint _tokenId) public view returns (uint value_) {
        // Check if we have an active buyback offer
        BuybackOffer memory offer = buybackOffers[_tokenId];
        if (offer.expiry > block.timestamp && offer.value > 0) {
            value_ = offer.value;
        }
    }

    /**
     * Calculates the buyback offer for a token.
     *
     * @param _tokenId The Slab tokenId
     *
     * @return value_ The USDC amount the token is offered
     */
    function _sellBackQuote(uint _tokenId) internal view returns (uint value_) {
        // Calculate the buyback offer for the token
        value_ = slab[_tokenId].value * _machineConfig.buybackPercentage / 100;

        // Check our minimum buyback value
        if (value_ < _machineConfig.minBuybackValue) {
            value_ = _machineConfig.minBuybackValue;
        }
    }

    /**
     * Allows an owner to close the machine.
     *
     * @dev This can be opened back up at a later date.
     *
     * @param _randomNumberGenerator The Random Number Generator contract to be used
     */
    function setRandomNumberGenerator(IRandomNumberGenerator _randomNumberGenerator) public onlyOwner {
        // Ensure that we don't set the random number generator to the zero address
        if (address(_randomNumberGenerator) == address(0)) {
            revert InvalidRandomNumberGenerator();
        }

        randomNumberGenerator = _randomNumberGenerator;
    }

    /**
     * Allows an owner to close the machine.
     *
     * @dev This can be opened back up at a later date.
     *
     * @param _close If the machine should be closed (`true`) or opened (`false`)
     */
    function setClosed(bool _close) public onlyOwner {
        // Prevent the machine from being opened if no RNG contract has been set
        if (!_close && address(randomNumberGenerator) == address(0)) {
            revert RandomNumberGeneratorNotSet();
        }

        isClosed = _close;
        emit SlabMachineClosed(_close);
    }

    /**
     * Allows the machine to be shutdown by the owner. This will recover any unsold Slabs and
     * withdraw any USDC from the machine to the specified wallet.
     *
     * @dev Once this action has been undertaken, the machine can no longer be made active.
     *
     * @param _tokenRecipient The recipient of the ERC721 tokens
     * @param _usdcRecipient The recipient of the USDC tokens
     */
    function shutdown(address _tokenRecipient, address _usdcRecipient) public onlyOwner {
        // Ensure that the machine has not already been shutdown
        if (isShutdown) {
            revert SlabMachineIsShutdown();
        }

        // Ensure that we don't burn tokens or USDC to the zero address
        if (_tokenRecipient == address(0) || _usdcRecipient == address(0)) {
            revert InvalidRecipient();
        }

        // Set the machine to be both closed and shutdown
        isClosed = true;
        isShutdown = true;

        // Withdraw remaining NFTs. We run in reverse order as otherwise the index value
        // would be manipulated during withdrawals and revert.
        uint slabBalance = slabs.balanceOf(address(this));
        for (uint i = slabBalance; i > 0; --i) {
            uint tokenId = slabs.tokenOfOwnerByIndex(address(this), i - 1);
            slabs.transferFrom(address(this), _tokenRecipient, tokenId);
        }

        // Withdraw remaining USDC
        uint usdcBalance = usdc.balanceOf(address(this));
        if (usdcBalance > 0) {
            usdc.transfer(_usdcRecipient, usdcBalance);
        }

        emit SlabMachineShutdown(slabBalance, usdcBalance);
    }

    /**
     * Allows the owner to withdraw cards from the machine. This will reduce the stock of the rarity
     * and the value of the slab.
     *
     * @param _tokenIds The tokenIds to be removed
     */
    function withdrawCards(uint[] calldata _tokenIds) public onlyOwner {
        // Cache our variables
        uint tokenIdsLength = _tokenIds.length;
        uint tokenId;
        SlabDeposit memory slabData;

        // Loop through the slab tokens and remove them from the machine
        for (uint i; i < tokenIdsLength; ++i) {
            // Store our cached data for the loop
            tokenId = _tokenIds[i];
            slabData = slab[tokenId];

            // Ensure that the token is not pulled or redeemed
            if (slabs.ownerOf(tokenId) != address(this)) {
                continue;
            }

            // Remove the slab from the rarity enumerable
            _rarityTokens[slabData.rarity].remove(tokenId);

            // Delete the slab from the machine
            delete slab[tokenId];

            // Transfer the slab to the recipient
            slabs.transferFrom(address(this), msg.sender, tokenId);

            // Emit events so our subgraph reflects the changes
            emit SlabRemoved(tokenId, slabData.value, slabData.rarity);
            emit StockUpdated(slabData.rarity, _rarityTokens[slabData.rarity].length());
        }
    }

    /**
     * Allows the owner to withdraw USDC from the machine.
     *
     * @param _amount The amount of USDC to be withdrawn
     * @param _usdcRecipient The recipient of the USDC
     */
    function withdrawUSDC(address _usdcRecipient, uint _amount) public onlyOwner {
        // Ensure that we don't burn USDC to the zero address
        if (_usdcRecipient == address(0)) {
            revert InvalidRecipient();
        }

        // Ensure that we have sufficient USDC to withdraw
        if (usdc.balanceOf(address(this)) < _amount) {
            revert InsufficientUSDCLiquidity();
        }

        // Transfer the USDC to the recipient
        bool success = usdc.transfer(_usdcRecipient, _amount);
        if (!success) {
            revert PaymentFailed();
        }
    }

    /**
     * Returns the machine configuration.
     *
     * @return machineConfig_ The machine configuration
     */
    function machineConfig() public view returns (MachineConfig memory machineConfig_) {
        machineConfig_ = _machineConfig;
    }

    /**
     * Allows the machine configuration to be updated.
     *
     * @param _newMachineConfig The new machine configuration
     */
    function setMachineConfig(MachineConfig memory _newMachineConfig) public onlyOwner {
        _machineConfig = _newMachineConfig;
    }

    /**
     * Calculates the rarity of card to be pulled by the user, based on a passed seed.
     *
     * @param _seed The seed value
     *
     * @return rarity_ The `SlabRarity` to be pulled
     */
    function _determineRarity(uint _seed) internal view returns (SlabRarity rarity_) {
        return rarityCalculator.calculateRarity(_seed);
    }

    /**
     * Sets the rarity calculator contract.
     *
     * @param _rarityCalculator The rarity calculator contract
     */
    function setRarityCalculator(IRarityCalculator _rarityCalculator) public onlyOwner {
        // Ensure that we don't set the rarity calculator to the zero address
        if (address(_rarityCalculator) == address(0)) {
            revert InvalidRarityCalculator();
        }

        rarityCalculator = _rarityCalculator;
    }

    /**
     * Modifier to check if actions can be made against the machine. This will prevent
     * functions being executed if the machine is shutdown or closed.
     */
    modifier isActive() {
        // Check if the machine has been shutdown
        if (isShutdown) {
            revert SlabMachineIsShutdown();
        }

        // Check if the machine is closed
        if (isClosed) {
            revert SlabMachineIsClosed();
        }

        _;
    }

    /**
     * Modifier to check if the machine is not shutdown (for deposit operations)
     */
    modifier notShutdown() {
        if (isShutdown) {
            revert SlabMachineIsShutdown();
        }
        _;
    }

    /**
     * Modifier to check if the machine is not closed (for pull operations)
     */
    modifier notClosed() {
        if (isClosed) {
            revert SlabMachineIsClosed();
        }
        _;
    }
}
