// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

import {IOmniSystem, RenewalSentinel, RenewalInbox} from "RenewalSentinel.sol";

contract OmniMock is IOmniSystem {
    uint256 public requests;
    uint256 public chain;
    address public recipient;
    uint64 public gasLimit;
    bytes public payload;
    bytes32 public subscription;

    function subscribe(uint256 c, address a, uint256 t0, uint256 t1, uint256 t2, uint256 t3) external {
        subscription = keccak256(abi.encode(c, a, t0, t1, t2, t3));
    }

    function requestCallbackV_1_0(Callback calldata request) external {
        ++requests;
        chain = request.chainId;
        recipient = request.recipient;
        gasLimit = request.gasLimit;
        payload = request.payload;
    }

    function forward(RenewalSentinel sentinel, RenewalSentinel.LogRecord calldata record) external {
        sentinel.react(record);
    }

    receive() external payable {}

    function deliver(RenewalInbox inbox, address sentinel, uint256 id) external {
        inbox.flag(sentinel, id);
    }

    function chargeInbox(RenewalInbox inbox, uint256 amount) external {
        inbox.pay(amount);
    }

    function chargeSentinel(RenewalSentinel sentinel, uint256 amount) external {
        sentinel.pay(amount);
    }
}
