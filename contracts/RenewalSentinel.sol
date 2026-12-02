// SPDX-License-Identifier: MIT
pragma solidity 0.8.29;

interface IOmniSystem {
    struct Callback {
        uint256 chainId;
        address recipient;
        uint64 gasLimit;
        bytes payload;
    }

    function subscribe(uint256, address, uint256, uint256, uint256, uint256) external;
    function requestCallbackV_1_0(Callback calldata request) external;
}

contract RenewalInbox {
    address public immutable owner = msg.sender;
    address public immutable proxy;
    address public sentinel;
    uint96 public capCents;
    uint256 public quoteCount;
    uint256 public alertCount;

    struct Quote {
        uint96 priceCents;
        uint96 capCents;
        bool flagged;
    }

    mapping(uint256 => Quote) public quotes;

    event RenewalQuoted(uint256 indexed id, uint96 priceCents, uint96 capCents);
    event RenewalFlagged(uint256 indexed id, uint96 priceCents, uint96 capCents);
    event Withdrawn(address indexed to, uint256 amount);
    error Unauthorized();
    error InvalidConfig();
    error InvalidQuote();
    error PaymentFailed();

    constructor(address proxy_, uint96 capCents_) payable {
        if (proxy_ == address(0) || capCents_ == 0) revert InvalidConfig();
        proxy = proxy_;
        capCents = capCents_;
    }

    receive() external payable {}

    function bindSentinel(address sentinel_) external {
        if (msg.sender != owner) revert Unauthorized();
        if (sentinel != address(0) || sentinel_ == address(0)) revert InvalidConfig();
        sentinel = sentinel_;
    }

    function setCap(uint96 capCents_) external {
        if (msg.sender != owner) revert Unauthorized();
        if (capCents_ == 0) revert InvalidConfig();
        capCents = capCents_;
    }

    function recordQuote(uint96 priceCents) external {
        if (msg.sender != owner) revert Unauthorized();
        if (sentinel == address(0) || priceCents == 0) revert InvalidQuote();
        uint256 id = ++quoteCount;
        quotes[id] = Quote(priceCents, capCents, false);
        emit RenewalQuoted(id, priceCents, capCents);
    }

    function flag(address reactive, uint256 id) external {
        if (msg.sender != proxy || sentinel == address(0) || reactive != sentinel) {
            revert Unauthorized();
        }
        Quote storage quote = quotes[id];
        if (quote.flagged || quote.priceCents <= quote.capCents) return;
        quote.flagged = true;
        ++alertCount;
        emit RenewalFlagged(id, quote.priceCents, quote.capCents);
    }

    function pay(uint256 amount) external {
        if (msg.sender != proxy) revert Unauthorized();
        if (amount == 0) return;
        (bool paid,) = payable(proxy).call{value: amount}("");
        if (!paid) revert PaymentFailed();
    }

    function withdraw(uint256 amount) external {
        if (msg.sender != owner) revert Unauthorized();
        if (amount == 0) return;
        (bool paid,) = payable(owner).call{value: amount}("");
        if (!paid) revert PaymentFailed();
        emit Withdrawn(owner, amount);
    }
}

contract RenewalSentinel {
    struct LogRecord {
        uint256 chainId;
        address contractAddress;
        uint256 topic0;
        uint256 topic1;
        uint256 topic2;
        uint256 topic3;
        bytes data;
        uint256 blockNumber;
        uint256 opCode;
        uint256 blockHash;
        uint256 txHash;
        uint256 logIndex;
    }

    uint256 private constant RENEWAL_TOPIC = uint256(keccak256("RenewalQuoted(uint256,uint96,uint96)"));
    uint256 private constant IGNORE = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313ad;
    // Sepolia proxy reserves _extraGas 150k + _maxChargeGas 50k before calling flag().
    uint64 private constant CALLBACK_GAS = 400_000;

    address public immutable owner = msg.sender;
    address public immutable system;
    address public immutable inbox;
    uint256 public immutable originChain;
    mapping(uint256 => bool) public requested;
    event Withdrawn(address indexed to, uint256 amount);
    error Unauthorized();
    error InvalidConfig();
    error PaymentFailed();

    constructor(address system_, uint256 originChain_, address inbox_) payable {
        if (system_.code.length == 0 || originChain_ == 0 || inbox_ == address(0)) revert InvalidConfig();
        system = system_;
        originChain = originChain_;
        inbox = inbox_;
        IOmniSystem(system_).subscribe(originChain_, inbox_, RENEWAL_TOPIC, IGNORE, IGNORE, IGNORE);
    }

    receive() external payable {}

    function react(LogRecord calldata record) external {
        if (msg.sender != system) revert Unauthorized();
        if (
            record.chainId != originChain || record.contractAddress != inbox ||
            record.topic0 != RENEWAL_TOPIC || record.opCode != 2 || record.data.length != 64
        ) return;
        uint256 id = record.topic1;
        if (id == 0 || requested[id]) return;
        (uint96 price, uint96 cap) = abi.decode(record.data, (uint96, uint96));
        if (price <= cap) return;
        requested[id] = true;
        IOmniSystem(system).requestCallbackV_1_0(
            IOmniSystem.Callback(originChain, inbox, CALLBACK_GAS, abi.encodeCall(RenewalInbox.flag, (address(0), id)))
        );
    }

    function pay(uint256 amount) external {
        if (msg.sender != system) revert Unauthorized();
        if (amount == 0) return;
        (bool paid,) = payable(system).call{value: amount}("");
        if (!paid) revert PaymentFailed();
    }

    function withdraw(uint256 amount) external {
        if (msg.sender != owner) revert Unauthorized();
        if (amount == 0) return;
        (bool paid,) = payable(owner).call{value: amount}("");
        if (!paid) revert PaymentFailed();
        emit Withdrawn(owner, amount);
    }
}
