import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @chum/core and @chum/protocol are pure and used in client components;
  // @chum/data uses Node fs/env and stays strictly on the server.
  transpilePackages: ["@chum/core", "@chum/protocol"],
  serverExternalPackages: ["@chum/data"],
  // The committed market snapshot and Replay scenarios are read at request
  // time, so they must be traced into a deployed bundle.
  outputFileTracingIncludes: {
    "/**": ["../../data/market/**", "../../data/replays/**"],
  },
};

export default nextConfig;
