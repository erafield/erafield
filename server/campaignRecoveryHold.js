/*! Open Historia - native and client recovery-hold contract. */
export const CAMPAIGN_RECOVERY_HELD = "CAMPAIGN_RECOVERY_HELD";
export const CAMPAIGN_RECOVERY_MESSAGE = "This campaign needs recovery before it can be opened or exported.";

export class CampaignRecoveryHoldError extends Error {
  constructor(gameId, cause) {
    super(CAMPAIGN_RECOVERY_MESSAGE, { cause });
    this.name = "CampaignRecoveryHoldError";
    this.code = CAMPAIGN_RECOVERY_HELD;
    this.gameId = gameId;
  }
}

export const assertCampaignRecoveryReady = game => {
  if (game?.recoveryHold) throw new CampaignRecoveryHoldError(game.id);
  return game;
};
