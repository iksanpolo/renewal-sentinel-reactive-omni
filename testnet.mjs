import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { Contract, ContractFactory, JsonRpcProvider, Wallet, formatEther, getAddress, parseEther } from 'ethers';
import { compile } from './compile.mjs';

const chains = {
  origin: {
    id: 11155111n,
    rpc: process.env.SEPOLIA_RPC ?? 'https://ethereum-sepolia-rpc.publicnode.com',
    explorer: 'https://sepolia.etherscan.io',
  },
  reactive: {
    id: 5318007n,
    rpc: process.env.LASNA_RPC ?? 'https://lasna-rpc.rnk.dev/',
    explorer: 'https://lasna.reactscan.net',
  },
};
const proxy = '0xAa14d9Cd0f788Ca23d11805986C1d8bd035D23b4';
const system = '0x8888888888888888888888888888888888888888';
const faucet = '0x9b9BB25f1A81078C544C829c5EB7822d747Cf434';
const keyFile = process.env.TESTNET_KEY_FILE ?? resolve(homedir(), '.config/dorahacks-testnet/renewal-sentinel.key');
const wallet = new Wallet(readFileSync(keyFile, 'utf8').trim());
const abi = compile();
const [command, ...args] = process.argv.slice(2);

async function providerFor(chain) {
  const provider = new JsonRpcProvider(chain.rpc);
  const {chainId} = await provider.getNetwork();
  if (chainId !== chain.id) throw new Error(`Expected testnet chain ${chain.id}, got ${chainId}`);
  return provider;
}

function numberArg(value) {
  if (!/^\d+$/.test(value ?? '') || BigInt(value) <= 0n || BigInt(value) >= 2n ** 96n) {
    throw new Error('Use positive whole cents smaller than 2^96.');
  }
  return BigInt(value);
}

async function report(tx, chain) {
  console.log(`Broadcast: ${chain.explorer}/tx/${tx.hash}`);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw new Error('Transaction did not confirm successfully.');
  console.log(`Confirmed in block ${receipt.blockNumber}`);
  return receipt;
}

async function deploy(name, chain, data, funding) {
  const provider = await providerFor(chain);
  const artifact = abi[name];
  const factory = new ContractFactory(artifact.abi, artifact.evm.bytecode.object, wallet.connect(provider));
  const overrides = {value: parseEther(funding)};
  if (chain.id === chains.reactive.id) {
    // Lasna RPC currently suggests a zero tip, but its nodes reject a zero-tip transaction.
    const block = await provider.getBlock('latest');
    if (block?.baseFeePerGas == null) throw new Error('Cannot read Lasna base fee.');
    overrides.maxPriorityFeePerGas = 1n;
    overrides.maxFeePerGas = block.baseFeePerGas * 2n + 1n;
  }
  const contract = await factory.deploy(...data, overrides);
  await report(contract.deploymentTransaction(), chain);
  const address = await contract.getAddress();
  if (await provider.getCode(address) === '0x') throw new Error('No deployed contract code found.');
  console.log(`${name}: ${address}`);
}

async function inboxAt(address) {
  const provider = await providerFor(chains.origin);
  const normalized = getAddress(address);
  if (await provider.getCode(normalized) === '0x') throw new Error('No inbox code at that address.');
  const inbox = new Contract(normalized, abi.RenewalInbox.abi, wallet.connect(provider));
  if (await inbox.proxy() !== getAddress(proxy)) throw new Error('Inbox does not use the official Sepolia proxy.');
  return inbox;
}

switch (command) {
  case 'status':
    console.log(`Project wallet: ${wallet.address}`);
    await Promise.all(Object.values(chains).map(async (chain) => {
      const provider = await providerFor(chain);
      console.log(`Chain ${chain.id}: ${formatEther(await provider.getBalance(wallet.address))}`);
    }));
    break;
  case 'fund-lasna': {
    const value = parseEther(args[0]);
    if (value <= 0n || value > parseEther('5')) throw new Error('Use at most 5 Sepolia ETH.');
    const provider = await providerFor(chains.origin);
    if (await provider.getCode(faucet) === '0x') throw new Error('No faucet contract on Sepolia.');
    await report(await wallet.connect(provider).sendTransaction({to: faucet, value}), chains.origin);
    break;
  }
  case 'deploy-inbox':
    await deploy('RenewalInbox', chains.origin, [proxy, numberArg(args[0])], args[1] ?? '0.005');
    break;
  case 'deploy-sentinel': {
    const inbox = await inboxAt(args[0]);
    await deploy('RenewalSentinel', chains.reactive, [system, chains.origin.id, inbox.target], args[1] ?? '0.5');
    break;
  }
  case 'link': {
    const inbox = await inboxAt(args[0]);
    const provider = await providerFor(chains.reactive);
    const address = getAddress(args[1]);
    const reactive = new Contract(address, abi.RenewalSentinel.abi, provider);
    const [target, chainId, operator] = await Promise.all([reactive.inbox(), reactive.originChain(), reactive.system()]);
    if (target !== inbox.target || chainId !== chains.origin.id || operator !== getAddress(system)) {
      throw new Error('Sentinel is not configured for this inbox, origin chain and Omni system.');
    }
    await report(await inbox.bindSentinel(address), chains.origin);
    break;
  }
  case 'quote': {
    const inbox = await inboxAt(args[0]);
    const receipt = await report(await inbox.recordQuote(numberArg(args[1])), chains.origin);
    const logged = receipt.logs.map((log) => inbox.interface.parseLog(log)).find((log) => log?.name === 'RenewalQuoted');
    if (!logged) throw new Error('No RenewalQuoted event found.');
    console.log(`Quote ID: ${logged.args.id}`);
    break;
  }
  case 'verify': {
    const inbox = await inboxAt(args[0]);
    const quoteId = numberArg(args[1]);
    if (!/^\d+$/.test(args[2] ?? '') || !Number.isSafeInteger(Number(args[2]))) {
      throw new Error('Specify the non-negative origin block number.');
    }
    const quote = await inbox.quotes(quoteId);
    const flags = await inbox.queryFilter(inbox.filters.RenewalFlagged(quoteId), Number(args[2]));
    console.log(`Quote ${quoteId}: ${quote.priceCents} cents, cap ${quote.capCents}, flagged ${quote.flagged}`);
    for (const flag of flags) console.log(`Callback: ${chains.origin.explorer}/tx/${flag.transactionHash}`);
    break;
  }
  default:
    throw new Error('Specify status, fund-lasna, deploy-inbox, deploy-sentinel, link, quote or verify.');
}
