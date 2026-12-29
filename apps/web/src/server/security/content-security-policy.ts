const DEFAULT_IMAGE_ORIGINS = ['https://images.unsplash.com'];

export function parseCspExtraImageOrigins(value = ''): string[] {
  if (!value.trim()) return [];
  const origins = value.split(',').map((item) => item.trim());
  if (origins.some((origin) => !origin)) {
    throw new Error('CSP_EXTRA_IMAGE_ORIGINS must be a comma-separated list of HTTPS origins.');
  }

  const validated = origins.map((origin) => {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error('CSP_EXTRA_IMAGE_ORIGINS must be a comma-separated list of HTTPS origins.');
    }
    if (
      parsed.protocol !== 'https:'
      || parsed.origin !== origin
      || origin.includes('*')
      || parsed.username
      || parsed.password
    ) {
      throw new Error('CSP_EXTRA_IMAGE_ORIGINS must contain exact HTTPS origins without paths or credentials.');
    }
    return parsed.origin;
  });

  return [...new Set(validated)];
}

export function buildContentSecurityPolicy(
  nonce: string,
  production: boolean,
  extraImageOrigins: string[] = [],
): string {
  const imageSources = [...DEFAULT_IMAGE_ORIGINS, ...extraImageOrigins].join(' ');
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    `style-src 'self' 'nonce-${nonce}' https://fonts.googleapis.com`,
    "style-src-attr 'unsafe-inline'",
    `img-src 'self' data: blob: ${imageSources}`,
    "font-src 'self' data: https://fonts.gstatic.com",
    "connect-src 'self'",
    "frame-src 'self' blob: https://zoom.us https://*.zoom.us",
    "form-action 'self' https://sandbox.sslcommerz.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
  ];
  if (production) directives.push('upgrade-insecure-requests');
  return directives.join('; ');
}
