// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "./Base.t.sol";

/// @dev The grid is Takeover's own code. These tests pin the settings InkGacha runs it with.
contract GridTest is Base {
    function test_takeoverSplit() public {
        _seats(alice, 0, 1, 100e6, 6e6);
        uint256 pot = usdc.balanceOf(address(vault));
        uint256 a = usdc.balanceOf(alice);
        _seats(bob, 0, 1, 50e6, 110e6);
        assertEq(usdc.balanceOf(alice) - a, 95e6, "90% of the price plus the 5 USDC deposit");
        assertEq(usdc.balanceOf(address(vault)) - pot, 8e6, "8% to the pot");
        assertEq(grid.protocolSeatSaleFees(id), 0.02e6 + 2e6, "2% to the treasury");
        assertEq(grid.seats(id, 0).holder, bob);
    }

    function test_unpaidSeatGoesToAFallingAuction() public {
        _seats(alice, 0, 1, 100e6, 2e6); // 1 USDC deposit against 5 a week
        vm.warp(T0 + 2 days);
        grid.pokeTax(id, _ids(0));
        assertEq(grid.seats(id, 0).holder, address(0));
        vm.warp(T0 + 2 days + 15 minutes); // half of the 30 minutes
        uint256 a = usdc.balanceOf(alice);
        _seats(bob, 0, 1, 10e6, 60e6);
        assertEq(grid.seats(id, 0).holder, bob);
        assertEq(grid.seats(id, 0).deposit, 10e6, "paid 50, kept 10");
        assertEq(usdc.balanceOf(alice) - a, 42.5e6, "85% after the 5% penalty");
    }

    function test_priceCooldown() public {
        _seats(alice, 0, 1, 100e6, 6e6);
        vm.prank(alice);
        vm.expectRevert();
        grid.setPrice(id, 0, 50e6);
        vm.warp(T0 + 20 minutes);
        vm.prank(alice);
        grid.setPrice(id, 0, 50e6);
    }
}
