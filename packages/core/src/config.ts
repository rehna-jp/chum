/**
 * The project name lives here and nowhere else (see AGENTS.md).
 * UI copy, the server banner and the README should import this constant.
 */
export const PROJECT_NAME = "Chum";

export const PROJECT_TAGLINE = "Don't be the chum.";

/**
 * Every Coingecko-backed number shown to a player must carry this label.
 * Follow https://brand.coingecko.com/resources/attribution-guide.
 */
export const COINGECKO_ATTRIBUTION = "Data provided by CoinGecko";
export const COINGECKO_ATTRIBUTION_URL = "https://www.coingecko.com";

/** Default swap fee charged on every paper fill (0.30%), per spec 6.2. */
export const DEFAULT_FEE_RATE = 0.003;

/**
 * A single trade may not exceed 5% of pool liquidity (spec 6.2). This is the
 * guard against "one order drains the pool" fantasy fills.
 */
export const MAX_POSITION_FRACTION_OF_LIQUIDITY = 0.05;

/** Default price source recorded on a fill receipt. Callers pass provenance when they have it. */
export const DEFAULT_PRICE_SOURCE = "coingecko";
