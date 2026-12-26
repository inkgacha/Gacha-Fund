// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from '@openzeppelin/contracts/token/ERC20/IERC20.sol';

import {SlabRarity} from '@slabcash/SlabRarity.sol';

import {IRarityCalculator} from '@slabcash/interfaces/IRarityCalculator.sol';
import {ISlab} from '@slabcash/interfaces/ISlab.sol';

/**
 * This contract holds {Slab} ERC721 tokens and then allows users to "pull" a random Slab
 * from the machine. This costs a flat USDC price.
 *
 * The randomisation element is performed by Chainlink VRF, which then returns provenly random
 * seeds that determine the rarity and subsequent {Slab} tokenId that is sent to the caller.
 */
interface ISlabMachine {
    error InsufficientUSDCLiquidity();
    error InvalidPullCount(uint _amount, uint _maxAmount);
    error InvalidRandomNumberGenerator();
    error InvalidRarityCalculator();
    error InvalidRecipient();
    error InvalidRequest(uint _requestId);
    error InvalidSender(address _sender, address _expectedSender);
    error PaymentFailed();
    error RandomNumberGeneratorNotSet();
    error SellBackNotEligible(uint _tokenId);
    error SlabMachineIsClosed();
    error SlabMachineIsShutdown();

    event SlabBoughtBack(address _sender, uint _tokenId, uint _buybackAmount, SlabRarity _rarity);
    event SlabDeposited(uint _tokenId, uint _value, SlabRarity _rarity);
    event SlabPullFailed(SlabRarity _rarity, address _creator);
    event SlabPullRequested(address _sender, uint _requestId, MachineRequest _request);
    event SlabPulled(address _recipient, uint _requestId, uint _tokenId, uint _slabValue, SlabRarity _rarity);
    event SlabMachineClosed(bool _closed);
    event SlabMachineInitialized();
    event SlabMachineShutdown(uint _slabs, uint _usdc);
    event SlabRemoved(uint _tokenId, uint _value, SlabRarity _rarity);
    event SlabValueUpdated(uint _tokenId, uint _value);
    event StockUpdated(SlabRarity _rarity, uint _remaining);

    /**
     * Holds information about the machine details.
     *
     * @custom:member usdcPullPrice The USDC price to pull a {Slab} from the machine
     * @custom:member buybackPercentage The percentage offered for buybacks, based on the `value` of the SlabDeposit
     * @custom:member buybackExpiry The amount of time that the buyback offer will be valid for after being pulled
     * @custom:member maxPulls The maximum number of tokens that can be pulled from the machine
     */
    struct MachineConfig {
        uint usdcPullPrice;
        uint minBuybackValue;
        uint buybackPercentage;
        uint buybackExpiry;
        uint maxPulls;
    }

    /**
     * Holds information abouts slabs that have been added to the machine.
     *
     * @custom:member tokenId The {Slab} tokenId
     * @custom:member value The perceived USDC value of the slab
     * @custom:member rarity The rarity classification of the slab
     */
    struct SlabDeposit {
        uint tokenId;
        uint value;
        SlabRarity rarity;
    }

    /**
     * Stores the machine request being made.
     *
     * @custom:member creator The address that created the request
     * @custom:member slabs The number of slabs being pulled
     *
     * @custom:member complete If the request has been completed
     * @custom:member recipient The recipient of the pulled slab(s)
     * @custom:member requestId The requestId from Chainlink
     */
    struct MachineRequest {
        // General
        address creator;
        uint slabs;

        // Completion state
        bool complete;
        address recipient;
        uint requestId;
    }

    /**
     * Stores the buyback offer being made.
     *
     * @custom:member expiry The expiry timestamp of the offer
     * @custom:member value The USDC value of the offer
     */
    struct BuybackOffer {
        uint expiry;
        uint value;
    }

    function usdc() external view returns (IERC20 usdc_);
    function rarityCalculator() external view returns (IRarityCalculator rarityCalculator_);
    function slabs() external view returns (ISlab slab_);

    function machineConfig() external view returns (MachineConfig memory machineConfig_);

    function isShutdown() external view returns (bool isShutdown_);
    function isClosed() external view returns (bool isClosed_);

    function deposit(SlabDeposit[] calldata _slabs) external;
    function pull(uint _amount) external returns (uint requestId_);
    function pull(uint _amount, address _recipient) external returns (uint requestId_);
    function randomNumberCallback(uint _requestId, uint[] memory _randomNumbers) external;
    function sellBack(uint _tokenId) external returns (uint buybackAmount_);
    function sellBackQuote(uint _tokenId) external view returns (uint value_);

    /// Ownable calls

    function setClosed(bool _close) external;
    function setMachineConfig(MachineConfig memory _machineConfig) external;
    function shutdown(address _tokenRecipient, address _usdcRecipient) external;
    function setRarityCalculator(IRarityCalculator _rarityCalculator) external;
    function updateSlabValues(uint[] calldata _tokenIds, uint[] calldata _values) external;

    function withdrawCards(uint[] calldata _tokenIds) external;
    function withdrawUSDC(address _usdcRecipient, uint _amount) external;
}
