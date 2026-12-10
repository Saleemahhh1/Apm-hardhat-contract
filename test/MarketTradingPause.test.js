const { expect } = require("chai");
const { ethers, network } = require("hardhat");

describe("Market trading pause safety", function () {
  async function deployFixture() {
    const [admin, creator, trader, outsider, treasury] = await ethers.getSigners();

    const Token = await ethers.getContractFactory("APMToken");
    const token = await Token.deploy(admin.address);
    await token.waitForDeployment();

    const Factory = await ethers.getContractFactory("MarketFactory");
    const factory = await Factory.deploy(
      await token.getAddress(),
      treasury.address
    );
    await factory.waitForDeployment();

    const creationFee = ethers.parseUnits("100", 18);
    const stake = ethers.parseUnits("10", 18);

    for (const account of [creator, trader, outsider]) {
      await token.transfer(account.address, ethers.parseUnits("1000", 18));
    }
    await token.connect(creator).approve(await factory.getAddress(), creationFee);

    const latest = await ethers.provider.getBlock("latest");
    const deadline = latest.timestamp + 3600;
    await factory.connect(creator).createMarket("Will the benchmark rise?", deadline, 0);
    const marketAddress = await factory.allMarkets(0);
    const market = await ethers.getContractAt("PredictionMarket", marketAddress);

    return { admin, creator, trader, outsider, treasury, token, factory, market, deadline, stake };
  }

  async function allowStake(token, market, signer, amount) {
    await token.connect(signer).approve(await market.getAddress(), amount);
    await market.connect(signer).placeBet(1, amount);
  }

  it("starts unpaused and permits normal trading", async function () {
    const { creator, token, market, stake } = await deployFixture();
    expect(await market.tradingPaused()).to.equal(false);
    await allowStake(token, market, creator, stake);
    expect(await market.stakes(creator.address, 1)).to.equal(stake);
  });

  it("allows the market creator to pause but not resume trading", async function () {
    const { creator, factory, market } = await deployFixture();
    await factory.connect(creator).setMarketTradingPaused(await market.getAddress(), true);
    expect(await market.tradingPaused()).to.equal(true);
    await expect(
      factory.connect(creator).setMarketTradingPaused(await market.getAddress(), false)
    ).to.be.revertedWith("Only factory owner can resume");
    expect(await market.tradingPaused()).to.equal(true);
  });

  it("allows only the factory owner to resume a creator-paused market", async function () {
    const { admin, creator, factory, market } = await deployFixture();
    await factory.connect(creator).setMarketTradingPaused(await market.getAddress(), true);
    await factory.connect(admin).setMarketTradingPaused(await market.getAddress(), false);
    expect(await market.tradingPaused()).to.equal(false);
  });

  it("allows the factory owner to pause a market created by another wallet", async function () {
    const { admin, factory, market } = await deployFixture();
    await factory.connect(admin).setMarketTradingPaused(await market.getAddress(), true);
    expect(await market.tradingPaused()).to.equal(true);
  });

  it("rejects unrelated wallets from pausing or resuming", async function () {
    const { outsider, factory, market } = await deployFixture();
    await expect(
      factory.connect(outsider).setMarketTradingPaused(await market.getAddress(), true)
    ).to.be.revertedWith("Not authorized");
  });

  it("rejects unknown markets and unchanged pause states", async function () {
    const { admin, factory, market, outsider } = await deployFixture();
    await expect(
      factory.connect(admin).setMarketTradingPaused(outsider.address, true)
    ).to.be.revertedWith("Unknown market");
    await expect(
      factory.connect(admin).setMarketTradingPaused(await market.getAddress(), false)
    ).to.be.revertedWith("Trading status unchanged");
  });

  it("blocks placeBet while paused and restores it after authorized resume", async function () {
    const { admin, creator, factory, token, market, stake } = await deployFixture();
    await factory.connect(creator).setMarketTradingPaused(await market.getAddress(), true);
    await token.connect(creator).approve(await market.getAddress(), stake);
    await expect(market.connect(creator).placeBet(1, stake)).to.be.revertedWith("Trading paused");

    await factory.connect(admin).setMarketTradingPaused(await market.getAddress(), false);
    await market.connect(creator).placeBet(1, stake);
    expect(await market.stakes(creator.address, 1)).to.equal(stake);
  });

  it("keeps the deadline restriction active after trading is resumed", async function () {
    const { admin, creator, factory, token, market, deadline, stake } = await deployFixture();
    await factory.connect(creator).setMarketTradingPaused(await market.getAddress(), true);
    await factory.connect(creator).setMarketTradingPaused(await market.getAddress(), false);
    await network.provider.send("evm_setNextBlockTimestamp", [deadline]);
    await network.provider.send("evm_mine");
    await token.connect(creator).approve(await market.getAddress(), stake);
    await expect(market.connect(creator).placeBet(1, stake)).to.be.revertedWith("Betting closed");
    expect(await market.tradingPaused()).to.equal(false);
  });

  it("does not block normal reward claims after a paused market is resolved", async function () {
    const { admin, creator, trader, factory, token, market, deadline, stake } = await deployFixture();
    await allowStake(token, market, creator, stake);
    await token.connect(trader).approve(await market.getAddress(), stake);
    await market.connect(trader).placeBet(2, stake);

    await factory.connect(creator).setMarketTradingPaused(await market.getAddress(), true);
    await network.provider.send("evm_setNextBlockTimestamp", [deadline]);
    await network.provider.send("evm_mine");
    await factory.connect(admin).resolveMarket(await market.getAddress(), 1);

    const before = await token.balanceOf(creator.address);
    await market.connect(creator).claim();
    expect(await token.balanceOf(creator.address)).to.be.gt(before);
  });

  it("does not block refunds after a paused market enters refund mode", async function () {
    const { admin, creator, trader, factory, token, market, deadline, stake } = await deployFixture();
    await token.connect(trader).approve(await market.getAddress(), stake);
    await market.connect(trader).placeBet(2, stake);

    await factory.connect(creator).setMarketTradingPaused(await market.getAddress(), true);
    await network.provider.send("evm_setNextBlockTimestamp", [deadline]);
    await network.provider.send("evm_mine");
    await factory.connect(admin).resolveMarket(await market.getAddress(), 1);
    expect(await market.refundMode()).to.equal(true);

    const before = await token.balanceOf(trader.address);
    await market.connect(trader).claim();
    expect(await token.balanceOf(trader.address)).to.equal(before + stake);
  });

  it("preserves existing resolution authorization", async function () {
    const { outsider, factory, market } = await deployFixture();
    await expect(
      factory.connect(outsider).resolveMarket(await market.getAddress(), 1)
    ).to.be.revertedWith("Not authorized");
  });
});
