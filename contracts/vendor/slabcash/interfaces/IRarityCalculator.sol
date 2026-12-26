// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {SlabRarity} from '@slabcash/SlabRarity.sol';

/**
 * Calculates the rarity distribution of a slab based on a seed.
 */
interface IRarityCalculator {
    function calculateRarity(uint _seed) external view returns (SlabRarity rarity_);
}
