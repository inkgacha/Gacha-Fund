// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {DrandRNG} from "../contracts/DrandRNG.sol";
import {IRandomNumberGenerator} from "@slabcash/interfaces/IRandomNumberGenerator.sol";

contract DrandTest is Test {
    /// @dev Real quicknet signature for this round, taken from api.drand.sh.
    uint256 constant ROUND = 35154011;
    bytes constant SIG =
        hex"00000000000000000000000000000000111f2c3840f4d0be4d95a1e344689b9ab5c3e11417fc4a63fde5e000735acc2a96061db8120c48375608e56719097587000000000000000000000000000000000593f71592e8bff5ff7c9e9e6cf885ff6cc7031753f0ea3b973ff1cc57b7beae81fafc510397a5c165e0449965bce369";
    DrandRNG rng;
    uint256[] got;
    uint256 calls;

    function setUp() public {
        rng = new DrandRNG(address(this));
    }

    function randomNumberCallback(uint256, uint256[] memory n) external {
        ++calls;
        got = n;
    }

    function _at(uint256 round) internal {
        vm.warp(rng.GENESIS() + (round - 1) * rng.PERIOD());
    }

    function test_realSignature() public view {
        assertTrue(rng.verify(ROUND, SIG));
        assertFalse(rng.verify(ROUND + 1, SIG));
        assertFalse(rng.verify(ROUND, new bytes(128)), "point at infinity");
        assertFalse(rng.verify(ROUND, hex"00"));
        bytes memory bad = SIG;
        bad[127] ^= 0x01;
        assertFalse(rng.verify(ROUND, bad));
    }

    function test_requestIsDecidedByALaterRound() public {
        _at(ROUND - 11);
        uint256 r = rng.requestRandomNumbers(3);
        (uint64 round,,) = rng.requests(r);
        assertEq(round, ROUND);
        vm.prank(address(0xCAFE));
        rng.fulfill(r, SIG);
        assertEq(got.length, 3);
        assertTrue(got[0] != got[1] && got[1] != got[2]);
        vm.expectRevert(abi.encodeWithSelector(IRandomNumberGenerator.InvalidRequest.selector, r));
        rng.fulfill(r, SIG);
        assertEq(calls, 1);
    }

    function test_wrongRoundIsRefused() public {
        _at(ROUND - 10);
        uint256 r = rng.requestRandomNumbers(1);
        vm.expectRevert(DrandRNG.BadSignature.selector);
        rng.fulfill(r, SIG);
    }

    function test_onlyTheMachineAsks() public {
        vm.prank(address(0xCAFE));
        vm.expectRevert();
        rng.requestRandomNumbers(1);
    }
}
