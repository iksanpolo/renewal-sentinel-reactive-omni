import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import ganache from 'ganache';
import { AbiCoder, BrowserProvider, ContractFactory, ZeroAddress, id, keccak256 } from 'ethers';
import { compile } from '../compile.mjs';

const chain = 11155111n;
const limit = 1200n;
const topic = id('RenewalQuoted(uint256,uint96,uint96)');
const wildcard = 0xa65f96fc951c35ead38878e0f0b7a3c744a6f5ccc1476b313353ce31712313adn;
const coder = AbiCoder.defaultAbiCoder();
const artifacts = compile(true);
let engine, provider, owner, stranger, omni, inbox, sentinel;

async function deploy(name, ...args) {
  const contract = artifacts[name];
  const factory = new ContractFactory(contract.abi, contract.evm.bytecode.object, owner);
  const instance = await factory.deploy(...args);
  await instance.waitForDeployment();
  return instance;
}

async function send(transaction) {
  return (await transaction).wait();
}

function log(id, price, extra = {}) {
  return {
    chainId: chain, contractAddress: inbox.target, topic0: BigInt(topic), topic1: id,
    topic2: 0, topic3: 0, data: coder.encode(['uint96','uint96'], [price, limit]),
    blockNumber: 1, opCode: 2, blockHash: 0, txHash: 1, logIndex: 0, ...extra,
  };
}

before(async () => {
  engine = ganache.provider({ logging: { quiet: true } });
  provider = new BrowserProvider(engine, undefined, { cacheTimeout: -1 });
  owner = await provider.getSigner(0);
  stranger = await provider.getSigner(1);
  omni = await deploy('OmniMock');
  inbox = await deploy('RenewalInbox', omni.target, limit);
  sentinel = await deploy('RenewalSentinel', omni.target, chain, inbox.target);
});
after(async () => engine?.disconnect());

test('registers the exact origin and topic on Omni', async () => {
  assert.equal(await omni.subscription(), keccak256(coder.encode(
    ['uint256','address','uint256','uint256','uint256','uint256'],
    [chain, inbox.target, BigInt(topic), wildcard, wildcard, wildcard],
  )));
});

test('links the sender once and restricts quote submission', async () => {
  await assert.rejects(inbox.recordQuote.staticCall(1300));
  await assert.rejects(inbox.connect(stranger).bindSentinel.staticCall(sentinel.target));
  await send(inbox.bindSentinel(sentinel.target));
  await assert.rejects(inbox.bindSentinel.staticCall(sentinel.target));
  await assert.rejects(inbox.connect(stranger).recordQuote.staticCall(1300));
  await assert.rejects(inbox.recordQuote.staticCall(0));
});

test('records the cap at quote time and leaves equal or lower prices alone', async () => {
  await send(inbox.recordQuote(1200));
  await send(omni.forward(sentinel.target, log(1, 1200)));
  await send(inbox.recordQuote(1100));
  await send(omni.forward(sentinel.target, log(2, 1100)));
  await send(inbox.setCap(1000));
  assert.equal((await inbox.quotes(1)).capCents, 1200n);
  assert.equal(await omni.requests(), 0n);
  await send(inbox.setCap(limit));
});

test('rejects unauthorized system or callback calls and ignores irrelevant events', async () => {
  await assert.rejects(sentinel.react.staticCall(log(3, 1500)));
  await assert.rejects(inbox.flag.staticCall(sentinel.target, 3));
  await assert.rejects(omni.deliver.staticCall(inbox.target, await stranger.getAddress(), 3));
  await send(omni.forward(sentinel.target, log(3, 1500, { chainId: 1 })));
  await send(omni.forward(sentinel.target, log(3, 1500, { data: '0x' })));
  await send(omni.forward(sentinel.target, log(3, 1500, { contractAddress: ZeroAddress })));
  assert.equal(await omni.requests(), 0n);
});

test('runs one callback for an over-cap quote and ignores repeat delivery', async () => {
  const origin = await send(inbox.recordQuote(1500));
  const event = origin.logs.find((entry) => entry.topics[0] === topic);
  assert.ok(event);
  const record = log(BigInt(event.topics[1]), 1500, {
    contractAddress: event.address, data: event.data, opCode: event.topics.length,
    blockNumber: event.blockNumber, blockHash: BigInt(event.blockHash),
    txHash: BigInt(event.transactionHash), logIndex: event.index,
  });
  await send(omni.forward(sentinel.target, record));
  assert.equal(await omni.requests(), 1n);
  assert.equal(await omni.chain(), chain);
  assert.equal(await omni.recipient(), inbox.target);
  assert.equal(await omni.payload(), inbox.interface.encodeFunctionData('flag', [ZeroAddress, 3]));
  await send(omni.forward(sentinel.target, record));
  assert.equal(await omni.requests(), 1n);
  // Sepolia proxy: _extraGas 150k + _maxChargeGas 50k withheld, ~60k for intrinsic gas and config decoding.
  const flagGas = await omni.deliver.estimateGas(inbox.target, sentinel.target, 3);
  assert.ok(await omni.gasLimit() >= 260_000n + flagGas);
  await send(inbox.setCap(2000));
  const receipt = await send(omni.deliver(inbox.target, sentinel.target, 3));
  const flag = receipt.logs.map((entry) => inbox.interface.parseLog(entry)).find(Boolean);
  assert.deepEqual(Array.from(flag.args), [3n, 1500n, 1200n]);
  await send(omni.deliver(inbox.target, sentinel.target, 3));
  await send(omni.deliver(inbox.target, sentinel.target, 99));
  assert.equal(await inbox.alertCount(), 1n);
  assert.equal((await inbox.quotes(3)).flagged, true);
});

test('restricts pay() to proxy/system and transfers service fees safely', async () => {
  await send(owner.sendTransaction({ to: inbox.target, value: 1_000_000n }));
  await send(owner.sendTransaction({ to: sentinel.target, value: 2_000_000n }));

  await assert.rejects(inbox.pay.staticCall(100n));
  await assert.rejects(inbox.connect(stranger).pay.staticCall(100n));
  await assert.rejects(sentinel.pay.staticCall(100n));
  await assert.rejects(sentinel.connect(stranger).pay.staticCall(100n));

  const omniBefore = await provider.getBalance(omni.target);
  await send(omni.chargeInbox(inbox.target, 0n));
  await send(omni.chargeSentinel(sentinel.target, 0n));
  assert.equal(await provider.getBalance(omni.target), omniBefore);

  await send(omni.chargeInbox(inbox.target, 300_000n));
  await send(omni.chargeSentinel(sentinel.target, 500_000n));
  assert.equal(await provider.getBalance(omni.target), omniBefore + 800_000n);
  assert.equal(await provider.getBalance(inbox.target), 700_000n);
  assert.equal(await provider.getBalance(sentinel.target), 1_500_000n);

  await assert.rejects(omni.chargeInbox.staticCall(inbox.target, 700_001n));
  await assert.rejects(omni.chargeSentinel.staticCall(sentinel.target, 1_500_001n));
});

test('allows only owner to withdraw remaining balance', async () => {
  await assert.rejects(inbox.connect(stranger).withdraw.staticCall(100n));
  await assert.rejects(sentinel.connect(stranger).withdraw.staticCall(100n));

  await send(inbox.withdraw(0n));
  await send(sentinel.withdraw(0n));
  assert.equal(await provider.getBalance(inbox.target), 700_000n);
  assert.equal(await provider.getBalance(sentinel.target), 1_500_000n);

  const inboxReceipt = await send(inbox.withdraw(700_000n));
  const inboxEvent = inboxReceipt.logs.map((entry) => inbox.interface.parseLog(entry)).find((e) => e?.name === 'Withdrawn');
  assert.ok(inboxEvent);
  assert.equal(inboxEvent.args.to, await owner.getAddress());
  assert.equal(inboxEvent.args.amount, 700_000n);
  assert.equal(await provider.getBalance(inbox.target), 0n);

  const sentinelReceipt = await send(sentinel.withdraw(1_500_000n));
  const sentinelEvent = sentinelReceipt.logs.map((entry) => sentinel.interface.parseLog(entry)).find((e) => e?.name === 'Withdrawn');
  assert.ok(sentinelEvent);
  assert.equal(sentinelEvent.args.to, await owner.getAddress());
  assert.equal(sentinelEvent.args.amount, 1_500_000n);
  assert.equal(await provider.getBalance(sentinel.target), 0n);

  await assert.rejects(inbox.withdraw.staticCall(1n));
  await assert.rejects(sentinel.withdraw.staticCall(1n));
});
