import { readFileSync } from 'node:fs';
import solc from 'solc';

export function compile(includeMocks = false) {
  const sources = {
    'RenewalSentinel.sol': {
      content: readFileSync(new URL('./contracts/RenewalSentinel.sol', import.meta.url), 'utf8'),
    },
  };
  if (includeMocks) {
    sources['OmniMock.sol'] = {
      content: readFileSync(new URL('./test/OmniMock.sol', import.meta.url), 'utf8'),
    };
  }
  const input = {
    language: 'Solidity',
    sources,
    settings: {
      evmVersion: 'shanghai',
      optimizer: { enabled: true, runs: 200 },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } },
    },
  };
  const result = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (result.errors ?? []).filter((item) => item.severity === 'error');
  if (errors.length) throw new Error(errors.map((item) => item.formattedMessage).join('\n'));
  return Object.assign({}, ...Object.values(result.contracts));
}
