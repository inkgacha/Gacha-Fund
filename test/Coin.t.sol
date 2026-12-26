// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import "./Base.t.sol";

contract CoinTest is Base {
    function _cardMoney() internal {
        _stock(1, 200e6);
        uint256 t = _pullCard(7);
        vm.prank(alice);
        vault.buy(t);
    }

    function test_launchOnceAndReturnTheRest() public {
        vm.prank(owner);
        address coin = desk.launch{value: 1.001 ether}(abi.encodeCall(MockHookit.launch, ("InkGacha", "INKGACHA")));
        assertEq(owner.balance, 10 ether - 0.501 ether, "change comes back");
        assertEq(IERC20(coin).balanceOf(owner), 0.5 ether * 1e8, "launch buy goes to the owner");
        assertEq(address(desk).balance, 0);
        assertEq(hookit.creator(), address(desk));
        vm.prank(owner);
        vm.expectRevert(HookitYield.AlreadyLaunched.selector);
        desk.launch(abi.encodeCall(MockHookit.launch, ("B", "B")));
    }

    function test_swapFeesReachSeatsEvenly() public {
        _launch();
        _seats(alice, 0, 3, 10e6, 5e6);
        _seats(bob, 3, 1, 10e6, 5e6);
        hookit.earn{value: 2.56 ether}(); // 0.01 ETH a seat
        vm.prank(alice);
        grid.claimFees(_ids(id));
        vm.prank(bob);
        grid.claimFees(_ids(id));
        assertEq(alice.balance, 0.03 ether);
        assertEq(bob.balance, 0.01 ether);
    }

    function test_unsoldSeatYieldIsBurned() public {
        _launch();
        _seats(alice, 0, 56, 10e6, 5e6);
        hookit.earn{value: 0.0256 ether}();
        vm.prank(anyone, anyone);
        uint256 burned = burner.buyAndBurn(0);
        assertEq(burned, 0.02 ether * 1e8, "200 unsold seats");
        assertEq(IERC20(desk.coin()).balanceOf(burner.DEAD()), burned);
    }

    function test_burnIsOpenCappedAndSpaced() public {
        vm.prank(anyone, anyone);
        vm.expectRevert(Burner.CoinNotLaunched.selector);
        burner.buyAndBurn(0);
        _launch();
        vm.prank(anyone, anyone);
        vm.expectRevert(Burner.NothingToBurn.selector);
        burner.buyAndBurn(0);

        _seats(alice, 0, 1, 10e6, 5e6);
        _cardMoney(); // 199.9 USDC
        vm.expectRevert(Burner.WalletsOnly.selector);
        burner.buyAndBurn(0);
        uint256 want = uint256(100e6) * 1e20 / 3000;
        vm.prank(anyone, anyone);
        vm.expectRevert("minOut");
        burner.buyAndBurn(want + 1);
        vm.prank(anyone, anyone);
        assertEq(burner.buyAndBurn(want), want);
        assertEq(vault.totalBuybackAmount(), 0);
        assertEq(usdc.balanceOf(address(burner)), 99.9e6);
        vm.prank(anyone, anyone);
        vm.expectRevert(Burner.CoolingDown.selector);
        burner.buyAndBurn(0);
        vm.warp(block.timestamp + 5 minutes);
        vm.prank(anyone, anyone);
        burner.buyAndBurn(0);
        assertEq(usdc.balanceOf(address(burner)), 0);
    }

    function test_burnLeavesThePotAlone() public {
        _launch();
        _seats(alice, 0, 1, 10e6, 5e6);
        _cardMoney();
        usdc.mint(address(vault), 33e6);
        uint256 pot = vault.availableUsdc();
        vm.prank(anyone, anyone);
        burner.buyAndBurn(0);
        assertEq(vault.availableUsdc(), pot);
        assertEq(usdc.balanceOf(address(vault)), pot);
    }
}
