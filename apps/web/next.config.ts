import type { NextConfig } from 'next';
import { getSecurityHeaders } from './src/server/security/security-headers';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [{ source: '/(.*)', headers: getSecurityHeaders(process.env.NODE_ENV === 'production') }];
  },
};

export default nextConfig;
