# V2 Remix deployment and Add Contract guide

This guide uses the existing V2 Solidity architecture. It does not change contract logic or deploy anything.

## Correct deployment order

1. Compile `APMToken.sol` and use the existing deployed APM ERC-20 token address (18 decimals).
2. Deploy `MarketFactoryV2` with exactly two constructor arguments:
   - `tokenAddress`: the deployed APM token contract address.
   - `treasuryAddress`: the treasury wallet address.
3. Deploy `MarketDeployerV2` with exactly one constructor argument:
   - `factoryAddress`: the deployed `MarketFactoryV2` address.
4. Attach the deployed factory address using the **MarketFactoryV2** compiled contract artifact (not an interface). Confirm that its functions include `setMarketDeployer(address)`, `createMarket(string,uint256)`, `marketDeployer()`, `token()`, and `treasury()`.
5. Attach the deployed deployer address using the **MarketDeployerV2** compiled contract artifact. Its ABI should expose `factory()` and `deployMarket(...)`.
6. Call `setMarketDeployer` once from the Factory owner, passing the deployed `MarketDeployerV2` address. The deployer must have been constructed with this exact factory address.

## Important: do not attach the interface ABI

`IMarketDeployerV2` is an interface declared inside `MarketFactoryV2.sol`. It is not the deployed factory. Its ABI does not contain `setMarketDeployer`. If Remix's contract selector shows `IMarketDeployerV2` (or another interface such as an old `IMemeMarketDeployer`), select **MarketFactoryV2** before using **At Address**. The repository's V2 source declares `IMarketDeployerV2`, not `IMemeMarketDeployer`; seeing the latter indicates Remix is compiling/selecting a different or stale workspace artifact.

## PredictionMarketV2 is factory-created, not a blank template

The existing `PredictionMarketV2` constructor requires six arguments in this exact order:

1. `tokenAddress` — deployed APM token address
2. `marketQuestion` — non-empty question
3. `marketDeadline` — future Unix timestamp in seconds
4. `factoryAddress` — deployed MarketFactoryV2 address
5. `treasuryAddress` — treasury wallet address
6. `marketOwner` — creator's wallet address

The constructor explicitly rejects an empty question and a deadline that is not in the future. Therefore, leaving question and deadline blank and clicking Deploy is not supported by the existing contract. Under the intended V2 flow, do **not** deploy PredictionMarketV2 manually: deploy and configure Factory + Deployer first, then call `createMarket(question, deadline)` on MarketFactoryV2 when a user creates a market. The Deployer creates the PredictionMarketV2 instance with all six values. This preserves the current Solidity design.

## Diagnosing Remix "invalid argument"

- `invalid address argument ... value=""` means at least one address argument supplied to the selected constructor/function is blank or malformed. Check every address field and ensure it is a full `0x` + 40-hex-character address.
- A blank `marketQuestion` or `marketDeadline` is a different issue: once valid addresses are encoded, the constructor rejects the empty question or non-future deadline with its Solidity require checks.
- If an address is added in Remix and the wrong functions appear, the selected compiled ABI is wrong. Re-select the correct contract artifact before clicking **At Address**.

## Reproducible artifact check

Run:

```bash
npm install
npx hardhat compile
npm test
npm run verify:v2-artifacts
```

The verification checks the constructor signatures and confirms that the Factory artifact exposes `setMarketDeployer` and `createMarket`, while the interface artifact is not mistaken for the deployed Factory. No blockchain transaction is sent by these checks.
