// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {SlabRarity} from "@slabcash/SlabRarity.sol";
import {IRarityCalculator} from "@slabcash/interfaces/IRarityCalculator.sol";

/// @title RarityOdds
/// @notice Pack odds in basis points, fixed at deployment: common, uncommon, rare, mythic, legendary.
contract RarityOdds is IRarityCalculator {
    uint16[5] public weights;

    error WeightsMustSumTo10000();

    constructor(uint16[5] memory weights_) {
        uint256 sum;
        for (uint256 i; i < 5; ++i) sum += weights_[i];
        if (sum != 10_000) revert WeightsMustSumTo10000();
        weights = weights_;
    }

    function calculateRarity(uint256 seed) external view returns (SlabRarity) {
        // The machine reuses `seed` to pick the card inside the tier, so hash it first: otherwise
        // the tier and the card index would be tied together.
        uint256 roll = uint256(keccak256(abi.encode(seed))) % 10_000;
        uint256 edge;
        for (uint256 i; i < 4; ++i) {
            edge += weights[i];
            if (roll < edge) return SlabRarity(i);
        }
        return SlabRarity.LEGENDARY;
    }
}
