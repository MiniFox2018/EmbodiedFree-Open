import type { MetadataRoute } from 'next';

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  const isPrivateDeployment = Boolean((process.env.EMBODIED_READER_TOKEN || '').trim());
  if (isPrivateDeployment) {
    return {
      rules: [
        {
          userAgent: '*',
          disallow: ['/'],
        },
      ],
    };
  }

  const siteBaseUrl = (
    process.env.NEXT_PUBLIC_SITE_URL || 'https://embodiedfree.org'
  ).replace(/\/+$/, '');

  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/learn/'],
        disallow: ['/api/', '/login'],
      },
    ],
    sitemap: `${siteBaseUrl}/sitemap.xml`,
  };
}
