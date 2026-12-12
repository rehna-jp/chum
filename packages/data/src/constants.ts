/**
 * Coingecko identifiers used by the onchain endpoints.
 * Verified 2026-12-12 against GET /onchain/networks on the docs MCP; the
 * returned resource ids are prefixed `solana_<mint>`, confirming the id.
 */
export const SOLANA_NETWORK_ID = "solana";

/** Marker on every provenance record produced by this package. */
export const DATA_SOURCE_COINGECKO = "coingecko";
