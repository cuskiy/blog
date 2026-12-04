// Both the cache namespace and request URLs follow the published media bytes.
declare const __MEDIA_VERSION__: string;

export const dataCachePrefix = "blog-data-";
export const dataCache = `${dataCachePrefix}${__MEDIA_VERSION__}`;
export const mediaQuery = `?v=${__MEDIA_VERSION__}`;
