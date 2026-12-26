// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "./Base.t.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

contract VaultTest is Base {
    function test_seatSaleAndTaxFillThePot() public {
        _seats(alice, 0, 4, 100e6, 21e6); // 1 USDC each to buy, 20 USDC deposit, own price 100
        assertEq(vault.availableUsdc(), 3.92e6, "98% of the first sale goes to the pot");
        vm.warp(T0 + 7 days);
        uint256[] memory s = new uint256[](4);
        for (uint256 i; i < 4; ++i) s[i] = i;
        grid.pokeTax(id, s); // 5% a week of 400 USDC = 20
        assertEq(grid.taxRevenue(id), 16e6, "80% to the pot");
        assertEq(grid.protocolTaxFees(id), 4e6, "20% to the treasury");
        vault.claimTaxes();
        assertEq(vault.availableUsdc(), 19.92e6);
        grid.withdrawProtocolTaxFees(id);
        assertEq(usdc.balanceOf(treasury), 4e6);
    }

    function test_pullNeedsAFullPot() public {
        _stock(1, 100e6);
        usdc.mint(address(vault), 75e6 - 1);
        vm.expectRevert(GachaVault.InsufficientBalance.selector);
        vault.pull();
    }

    function test_pullUsesTaxStillInTheGrid() public {
        _stock(1, 100e6);
        _seats(alice, 0, 10, 1000e6, 101e6);
        vm.warp(T0 + 7 days);
        uint256[] memory s = new uint256[](10);
        for (uint256 i; i < 10; ++i) s[i] = i;
        grid.pokeTax(id, s);
        assertLt(vault.availableUsdc(), 75e6);
        vm.prank(anyone);
        uint256 r = vault.pull();
        rng.send(r, 12345);
        assertEq(slabs.balanceOf(address(vault)), 1);
    }

    function test_pullWhenMachineIsClosed() public {
        vm.prank(owner);
        machine.setClosed(true);
        usdc.mint(address(vault), 75e6);
        vm.expectRevert(GachaVault.SlabMachineUnavailable.selector);
        vault.pull();
    }

    function test_emptyTierRefundsThePot() public {
        usdc.mint(address(vault), 75e6);
        uint256 r = vault.pull();
        rng.send(r, 1);
        assertEq(vault.availableUsdc(), 75e6);
    }

    function test_priceFallsWithTimeAndSeats() public {
        _stock(1, 100e6);
        _seats(alice, 0, 1, 10e6, 5e6);
        uint256 t = _pullCard(7);
        assertEq(vault.quote(t, alice), 99.95e6);
        vm.warp(T0 + 3 hours);
        assertEq(vault.quote(t, alice), 96.2e6);
        vm.warp(T0 + 6 hours);
        assertEq(vault.quote(t, alice), 92.45e6);
        vm.warp(T0 + 12 hours);
        assertEq(vault.quote(t, alice), 85e6);
        vm.warp(T0 + 30 days);
        assertEq(vault.quote(t, alice), 85e6, "still for sale at the lowest price after the offer ends");
    }

    function test_allSeatsBuyAtTheFloorAtOnce() public {
        _stock(1, 100e6);
        _seats(alice, 0, 256, 1e6, 2e6);
        assertEq(vault.quote(_pullCard(7), alice), 85e6);
    }

    function test_onlySeatHoldersBuy() public {
        _stock(1, 100e6);
        uint256 t = _pullCard(7);
        vm.prank(bob);
        vm.expectRevert(GachaVault.NotSeatHolder.selector);
        vault.buy(t);
    }

    function test_buySetsAllMoneyAside() public {
        _stock(1, 100e6);
        _seats(alice, 0, 1, 10e6, 5e6);
        uint256 t = _pullCard(7);
        uint256 pot = vault.availableUsdc();
        vm.prank(alice);
        vault.buy(t);
        assertEq(slabs.ownerOf(t), alice);
        assertEq(vault.totalBuybackAmount(), 99.95e6);
        assertEq(vault.availableUsdc(), pot, "card money is not pot money");
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(GachaVault.SlabInvalid.selector, t));
        vault.buy(t);
    }

    function test_sellbackOnlyInItsWindow() public {
        _stock(1, 100e6);
        uint256 t = _pullCard(7);
        vm.warp(T0 + 12 hours - 1);
        vm.expectRevert(abi.encodeWithSelector(GachaVault.SlabInvalid.selector, t));
        vault.sellback(_ids(t));
        vm.warp(T0 + 24 hours);
        vm.expectRevert(abi.encodeWithSelector(GachaVault.SlabInvalid.selector, t));
        vault.sellback(_ids(t));
        vm.warp(T0 + 12 hours);
        vm.prank(anyone);
        assertEq(vault.sellback(_ids(t)), 85e6);
        assertEq(vault.totalBuybackAmount(), 85e6);
        assertEq(slabs.ownerOf(t), address(machine));
    }

    function test_onlyBurnerTakesCardMoney() public {
        vm.prank(owner);
        vm.expectRevert(GachaVault.Unauthorized.selector);
        vault.releaseBuyback();
        vm.prank(owner);
        vm.expectRevert(GachaVault.BadValue.selector);
        vault.setBurner(owner);
    }

    function test_newMachineWaitsTwoDaysAndNeedsAnEmptyVault() public {
        _stock(5, 100e6);
        uint256 t = _pullCard(7);
        vm.startPrank(owner);
        vm.expectRevert(GachaVault.TooEarly.selector);
        vault.acceptSlabMachine();
        vault.proposeSlabMachine(address(0xBEEF));
        vm.expectRevert(GachaVault.TooEarly.selector);
        vault.acceptSlabMachine();
        vm.warp(T0 + 2 days);
        vm.expectRevert(GachaVault.SlabInventoryNonEmpty.selector);
        vault.acceptSlabMachine();
        vm.stopPrank();
        _seats(alice, 0, 1, 10e6, 5e6);
        vm.prank(alice);
        vault.buy(t);
        usdc.mint(address(vault), 75e6);
        uint256 r = vault.pull();
        vm.prank(owner);
        vm.expectRevert(GachaVault.PullPending.selector);
        vault.acceptSlabMachine();
        rng.send(r, 20_000);
        t = slabs.tokenOfOwnerByIndex(address(vault), 0);
        vm.prank(alice);
        vault.buy(t);
        vm.prank(owner);
        vault.acceptSlabMachine();
        assertEq(address(vault.slabMachine()), address(0xBEEF));
    }

    function test_graceLimits() public {
        vm.startPrank(owner);
        vm.expectRevert(GachaVault.BadValue.selector);
        vault.setSellbackGracePeriod(59 minutes);
        vm.expectRevert(GachaVault.BadValue.selector);
        vault.setSellbackGracePeriod(12 hours + 1);
        vault.setSellbackGracePeriod(6 hours);
        vm.stopPrank();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.setSellbackGracePeriod(6 hours);
    }

    /// The buyer never pays less than the machine's offer (one unit of rounding aside) nor more than full price.
    function testFuzz_priceStaysInBand(uint256 value, uint8 seats, uint32 wait) public {
        value = bound(value, 1e6, 1_000_000e6);
        uint256 n = bound(seats, 1, 255);
        _stock(1, value);
        _seats(alice, 0, n, 1e6, 2e6);
        uint256 t = _pullCard(uint256(value));
        vm.warp(T0 + wait);
        (, uint256 offer) = machine.buybackOffers(t);
        uint256 price = vault.quote(t, alice);
        assertGe(price + 1, offer);
        assertLe(price, value);
    }
}
