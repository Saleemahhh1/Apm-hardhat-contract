const { expect } = require("chai");
const { ethers, network } = require("hardhat");

describe("PredictionMarketV2 position accounting and fixed claim fee", function () {
  async function deployFixture() {
    const [admin, creator, alice, bob, outsider, treasury] = await ethers.getSigners();

    const Token = await ethers.getContractFactory("APMToken");
    const token = await Token.deploy(admin.address);
    await token.waitForDeployment();

    const Factory = await ethers.getContractFactory("MarketFactoryV2");
    const factory = await Factory.deploy(await token.getAddress(), treasury.address);
    await factory.waitForDeployment();

    const Deployer = await ethers.getContractFactory("MarketDeployerV2");
    const deployer = await Deployer.deploy(await factory.getAddress());
    await deployer.waitForDeployment();
    await factory.setMarketDeployer(await deployer.getAddress());

    const thousand = ethers.parseEther("1000");
    for (const user of [creator, alice, bob, outsider]) {
      await token.transfer(user.address, thousand);
    }

    const latest = await ethers.provider.getBlock("latest");
    const deadline = latest.timestamp + 3600;
    await factory.connect(creator).createMarket("Will the APM agricultural benchmark rise?", deadline);
    const marketAddress = await factory.allMarkets(0);
    const market = await ethers.getContractAt("PredictionMarketV2", marketAddress);

    return { admin, creator, alice, bob, outsider, treasury, token, factory, deployer, market, marketAddress, deadline };
  }

  async function place(market, token, user, choice, amount) {
    const value = ethers.parseEther(String(amount));
    await token.connect(user).approve(await market.getAddress(), value);
    const receipt = await (await market.connect(user).placeBet(choice, value)).wait();
    return receipt;
  }

  async function resolveAtDeadline(factory, market, deadline, outcome = 1) {
    await network.provider.send("evm_setNextBlockTimestamp", [deadline]);
    await network.provider.send("evm_mine");
    const admin = await ethers.getSigner(await factory.owner());
    await factory.connect(admin).resolveMarket(await market.getAddress(), outcome);
  }

  it("creates V2 markets without an APM creation fee or token approval", async function () {
    const { creator, treasury, token, factory } = await deployFixture();
    expect(await token.allowance(creator.address, await factory.getAddress())).to.equal(0);
    expect(await token.balanceOf(creator.address)).to.equal(ethers.parseEther("1000"));
    expect(await token.balanceOf(treasury.address)).to.equal(0);
    expect(await factory.getMarketCount()).to.equal(1);
  });

  it("requires the factory owner to link a matching deployer exactly once", async function () {
    const { admin, creator, factory, deployer, market } = await deployFixture();
    expect(await factory.marketDeployer()).to.equal(await deployer.getAddress());
    await expect(factory.connect(creator).setMarketDeployer(await deployer.getAddress()))
      .to.be.reverted;
    await expect(factory.setMarketDeployer(await deployer.getAddress()))
      .to.be.revertedWith("Deployer already set");
    expect(await market.factory()).to.equal(await factory.getAddress());
  });

  it("rejects a configured deployer that returns an address without contract code", async function () {
    const [admin, creator, treasury] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("APMToken");
    const token = await Token.deploy(admin.address);
    await token.waitForDeployment();

    const Factory = await ethers.getContractFactory("MarketFactoryV2");
    const factory = await Factory.deploy(await token.getAddress(), treasury.address);
    await factory.waitForDeployment();

    const MockDeployer = await ethers.getContractFactory("MockMarketDeployerV2");
    const mockDeployer = await MockDeployer.deploy(await factory.getAddress(), "0x000000000000000000000000000000000000bEEF");
    await mockDeployer.waitForDeployment();
    await factory.setMarketDeployer(await mockDeployer.getAddress());

    const latest = await ethers.provider.getBlock("latest");
    await expect(
      factory.connect(creator).createMarket("Will the APM agricultural benchmark rise?", latest.timestamp + 3600)
    ).to.be.revertedWith("Invalid deployed market");
    expect(await factory.getMarketCount()).to.equal(0);
  });

  it("rejects a deployed contract whose market identity does not match the creation request", async function () {
    const [admin, creator, outsider, treasury] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("APMToken");
    const token = await Token.deploy(admin.address);
    await token.waitForDeployment();

    const Factory = await ethers.getContractFactory("MarketFactoryV2");
    const factory = await Factory.deploy(await token.getAddress(), treasury.address);
    await factory.waitForDeployment();

    const latest = await ethers.provider.getBlock("latest");
    const deadline = latest.timestamp + 3600;
    const Market = await ethers.getContractFactory("PredictionMarketV2");
    const mismatchedMarket = await Market.deploy(
      await token.getAddress(),
      "Different market identity",
      deadline,
      await factory.getAddress(),
      treasury.address,
      outsider.address
    );
    await mismatchedMarket.waitForDeployment();

    const MockDeployer = await ethers.getContractFactory("MockMarketDeployerV2");
    const mockDeployer = await MockDeployer.deploy(
      await factory.getAddress(),
      await mismatchedMarket.getAddress()
    );
    await mockDeployer.waitForDeployment();
    await factory.setMarketDeployer(await mockDeployer.getAddress());

    await expect(
      factory.connect(creator).createMarket("Will the APM agricultural benchmark rise?", deadline)
    ).to.be.revertedWith("Deployed market mismatch");
    expect(await factory.getMarketCount()).to.equal(0);
    expect(await factory.isMarket(await mismatchedMarket.getAddress())).to.equal(false);
  });

  it("enforces a 100 APM minimum for every YES and NO position on-chain", async function () {
    const { alice, token, market } = await deployFixture();
    await token.connect(alice).approve(await market.getAddress(), ethers.parseEther("99"));
    await expect(market.connect(alice).placeBet(1, ethers.parseEther("99")))
      .to.be.revertedWith("Minimum position is 100 APM");
    await expect(market.connect(alice).placeBet(2, ethers.parseEther("99")))
      .to.be.revertedWith("Minimum position is 100 APM");

    await place(market, token, alice, 1, 100);
    await place(market, token, alice, 2, 100);
    expect(await market.yesPositionCount()).to.equal(1);
    expect(await market.noPositionCount()).to.equal(1);
  });

  it("creates one immutable position per successful transaction and aggregates stakes separately", async function () {
    const { alice, token, market } = await deployFixture();
    await place(market, token, alice, 1, 100);
    await place(market, token, alice, 1, 150);
    await place(market, token, alice, 2, 200);

    expect(await market.totalPositionCount()).to.equal(3);
    expect(await market.userPositionCount(alice.address)).to.equal(3);
    expect(await market.stakes(alice.address, 1)).to.equal(ethers.parseEther("250"));
    expect(await market.stakes(alice.address, 2)).to.equal(ethers.parseEther("200"));

    const ids = await market.getUserPositionIdsPage(alice.address, 0, 10);
    expect(ids.map(String)).to.deep.equal(["1", "2", "3"]);
    expect(await market.getUserPositionIdsPage(alice.address, 3, 10)).to.deep.equal([]);
    await expect(market.getUserPositionIdsPage(alice.address, 0, 101))
      .to.be.revertedWith("Invalid page size");
  });

  it("counts unique wallets once overall and once per outcome, not once per transaction", async function () {
    const { alice, bob, token, market } = await deployFixture();
    await place(market, token, alice, 1, 100);
    await place(market, token, alice, 1, 100);
    await place(market, token, alice, 2, 100);
    await place(market, token, bob, 2, 100);

    expect(await market.participantCount()).to.equal(2);
    expect(await market.yesParticipantCount()).to.equal(1);
    expect(await market.noParticipantCount()).to.equal(2);
    expect(await market.yesPositionCount()).to.equal(2);
    expect(await market.noPositionCount()).to.equal(2);
    expect(await market.hasParticipatedOnChoice(alice.address, 1)).to.equal(true);
    expect(await market.hasParticipatedOnChoice(alice.address, 2)).to.equal(true);
  });

  it("charges exactly 10 APM to Treasury for each winning position claim", async function () {
    const { creator, alice, bob, treasury, token, factory, market, deadline } = await deployFixture();
    await place(market, token, alice, 1, 100);
    await place(market, token, alice, 1, 200);
    await place(market, token, bob, 2, 300);
    await resolveAtDeadline(factory, market, deadline, 1);

    const marketAddress = await market.getAddress();
    const treasuryBefore = await token.balanceOf(treasury.address);
    const aliceBefore = await token.balanceOf(alice.address);

    await expect(market.connect(alice).claimPosition(1))
      .to.emit(market, "RewardClaimed")
      .withArgs(alice.address, 1, ethers.parseEther("100"), ethers.parseEther("100"), ethers.parseEther("10"), ethers.parseEther("190"));
    await expect(market.connect(alice).claimPosition(2))
      .to.emit(market, "RewardClaimed")
      .withArgs(alice.address, 2, ethers.parseEther("200"), ethers.parseEther("200"), ethers.parseEther("10"), ethers.parseEther("390"));

    expect(await token.balanceOf(treasury.address)).to.equal(treasuryBefore + ethers.parseEther("20"));
    expect(await token.balanceOf(alice.address)).to.equal(aliceBefore + ethers.parseEther("580"));
    expect(await token.balanceOf(marketAddress)).to.equal(0);
    expect(await market.totalFeesCollected()).to.equal(ethers.parseEther("20"));
    expect(await market.totalWinningPositionsClaimed()).to.equal(2);
    await expect(market.connect(alice).claimPosition(1)).to.be.revertedWith("Position already claimed");
    await expect(market.connect(bob).claimPosition(3)).to.be.revertedWith("Position did not win");
  });

  it("binds every position claim to the original wallet owner", async function () {
    const { creator, alice, outsider, token, factory, market, deadline } = await deployFixture();
    await place(market, token, alice, 1, 100);
    await resolveAtDeadline(factory, market, deadline, 1);

    await expect(market.connect(outsider).claimPosition(1))
      .to.be.revertedWith("Not position owner");
    expect((await market.positions(1)).owner).to.equal(alice.address);
  });

  it("refunds each position in refund mode without charging the 10 APM reward fee", async function () {
    const { creator, bob, treasury, token, factory, market, deadline } = await deployFixture();
    await place(market, token, bob, 2, 100);
    await resolveAtDeadline(factory, market, deadline, 1);

    const treasuryBefore = await token.balanceOf(treasury.address);
    const bobBefore = await token.balanceOf(bob.address);
    expect(await market.refundMode()).to.equal(true);
    await expect(market.connect(bob).claimPosition(1))
      .to.emit(market, "RefundClaimed")
      .withArgs(bob.address, 1, ethers.parseEther("100"));
    expect(await token.balanceOf(bob.address)).to.equal(bobBefore + ethers.parseEther("100"));
    expect(await token.balanceOf(treasury.address)).to.equal(treasuryBefore);
    expect(await market.totalFeesCollected()).to.equal(0);
  });

  it("keeps trading paused authority scoped and does not grant keepers resolution authority", async function () {
    const { admin, creator, alice, outsider, factory, market, marketAddress } = await deployFixture();
    await factory.connect(admin).setMarketKeeper(marketAddress, alice.address, true);
    await factory.connect(alice).setMarketTradingPaused(marketAddress, true);
    expect(await market.tradingPaused()).to.equal(true);
    await expect(factory.connect(alice).resolveMarket(marketAddress, 1)).to.be.revertedWith("Only factory owner can resolve");
    await expect(factory.connect(alice).setMarketTradingPaused(marketAddress, false))
      .to.be.revertedWith("Only factory owner can resume");
    await factory.connect(admin).setMarketTradingPaused(marketAddress, false);
    expect(await market.tradingPaused()).to.equal(false);
    await expect(factory.connect(outsider).setMarketTradingPaused(marketAddress, true))
      .to.be.revertedWith("Not authorized");
    expect(await factory.owner()).to.equal(admin.address);
    expect(await market.owner()).to.equal(creator.address);
  });

  it("fails closed when an unknown outcome or a non-market caller attempts resolution", async function () {
    const { creator, outsider, factory, market, deadline } = await deployFixture();
    await network.provider.send("evm_setNextBlockTimestamp", [deadline]);
    await network.provider.send("evm_mine");
    await expect(factory.connect(outsider).resolveMarket(await market.getAddress(), 1))
      .to.be.revertedWith("Only factory owner can resolve");
    await expect(factory.connect(creator).resolveMarket(await market.getAddress(), 1))
      .to.be.revertedWith("Only factory owner can resolve");
    await expect(factory.connect(await ethers.getSigner(await factory.owner())).resolveMarket(await market.getAddress(), 3))
      .to.be.revertedWith("Invalid winning choice");
  });

  it("distributes claims across different winning wallets and rejects every losing position", async function () {
    const { creator, alice, bob, outsider, treasury, token, factory, market, deadline } = await deployFixture();
    await place(market, token, alice, 1, 100);
    await place(market, token, bob, 1, 200);
    await place(market, token, outsider, 2, 150);
    await resolveAtDeadline(factory, market, deadline, 1);

    await expect(market.connect(outsider).claimPosition(3))
      .to.be.revertedWith("Position did not win");
    await market.connect(alice).claimPosition(1);
    await market.connect(bob).claimPosition(2);

    expect(await market.totalWinningPositionsClaimed()).to.equal(2);
    expect(await token.balanceOf(treasury.address)).to.equal(ethers.parseEther("20"));
    expect(await token.balanceOf(await market.getAddress())).to.equal(0);
    await expect(market.connect(outsider).claimPosition(3))
      .to.be.revertedWith("Position did not win");
  });

  it("sends the final one-wei rounding remainder to Treasury after all winning positions claim", async function () {
    const { creator, alice, bob, outsider, treasury, token, factory, market, deadline } = await deployFixture();
    await place(market, token, alice, 1, 100);
    await place(market, token, bob, 1, 104);
    await place(market, token, outsider, 2, 100);
    await resolveAtDeadline(factory, market, deadline, 1);

    await market.connect(alice).claimPosition(1);
    await expect(market.connect(bob).claimPosition(2))
      .to.emit(market, "RoundingDustTransferred")
      .withArgs(treasury.address, 1n);

    expect(await market.totalWinningPositionsClaimed()).to.equal(2);
    expect(await market.totalFeesCollected()).to.equal(ethers.parseEther("20"));
    expect(await token.balanceOf(treasury.address)).to.equal(ethers.parseEther("20") + 1n);
    expect(await token.balanceOf(await market.getAddress())).to.equal(0);
  });

});
