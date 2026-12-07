import { fileURLToPath } from "node:url";
import path from "node:path";

const nextConfig = {
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      "@": path.join(path.dirname(fileURLToPath(import.meta.url)), "src"),
    };
    return config;
  },
};

export default nextConfig;
