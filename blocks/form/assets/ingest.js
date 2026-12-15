import { SUPPORTED_IMAGE_TYPES } from '../../shared/constants.js';
import { fileNameFromHref } from './media.js';
import { isValidFileName, uploadFile } from './upload.js';

/** Matches characters replaced when deriving an upload file name from a remote asset. */
const INVALID_FILE_NAME_CHARACTERS = /[/\\?#]+/g;

/**
 * Fallback upload stem when neither `selection.name` nor the URL path gives a valid file
 * name. The Media Bus hashes the uploaded bytes into `./media_<hash>.<ext>`, so this stem
 * does not cause collisions.
 */
const FALLBACK_FILE_NAME = 'asset';

/**
 * The accepted file extensions for each uploadable image MIME type. The first entry is the
 * canonical extension used when renaming a fetched file to match its MIME type.
 */
const IMAGE_MIME_EXTENSIONS = Object.freeze({
  'image/svg+xml': ['svg'],
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/gif': ['gif'],
  'image/avif': ['avif'],
  'image/webp': ['webp'],
});

/** Reverse lookup from lowercase file extension to uploadable MIME type. */
const MIME_BY_EXTENSION = Object.freeze(Object.fromEntries(
  Object.entries(IMAGE_MIME_EXTENSIONS)
    .flatMap(([mimeType, extensions]) => extensions.map((extension) => [extension, mimeType])),
));

/** The errors remote image ingestion reports to the author. */
const INGEST_ERRORS = Object.freeze({
  fetch: 'The selected AEM image could not be fetched for upload.',
  status: (status) => `Could not fetch the selected AEM image: status ${status}.`,
  body: 'Could not read the selected AEM image. Try again.',
  mimeType: 'The selected AEM image type is not supported for upload.',
});

/**
 * Strips parameters and normalizes a MIME type string.
 * @param {string} [value] The raw MIME type or Content-Type header value.
 * @returns {string} The lowercase MIME type without parameters, or an empty string.
 */
function normalizeMimeType(value) {
  if (typeof value !== 'string') {
    return '';
  }
  return value.split(';')[0].trim().toLowerCase();
}

/**
 * Builds a valid upload file name whose extension matches the fetched image MIME type.
 * @param {{ name?: string, href?: string }} selection The selected remote asset.
 * @param {string} mimeType The validated image MIME type.
 * @returns {string} A safe file name with a matching image extension.
 */
function buildUploadFileName({ name, href }, mimeType) {
  const rawName = typeof name === 'string' && name.trim() ? name.trim() : fileNameFromHref(href);
  const cleanedName = rawName.replace(INVALID_FILE_NAME_CHARACTERS, '-').trim();
  const baseName = isValidFileName(cleanedName) ? cleanedName : FALLBACK_FILE_NAME;

  const dotIndex = baseName.lastIndexOf('.');
  const extension = dotIndex > 0 ? baseName.slice(dotIndex + 1).toLowerCase() : '';
  if (MIME_BY_EXTENSION[extension] === mimeType) {
    return baseName;
  }

  const [targetExtension] = IMAGE_MIME_EXTENSIONS[mimeType];
  const stem = dotIndex > 0 ? baseName.slice(0, dotIndex) : baseName;
  return `${stem}.${targetExtension}`;
}

/**
 * Fetches a remote image URL and validates that its response body is a supported image.
 * @param {string} href The resolved image URL.
 * @param {Function} fetchAsset Fetches the asset URL.
 * @returns {Promise<{ blob: Blob, mimeType: string }|{ error: string }>} The image blob
 *   and MIME type, or an error.
 */
async function fetchRemoteImage(href, fetchAsset) {
  let response;
  try {
    response = await fetchAsset(href);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('AEM image fetch failed.', { href, error });
    return { error: INGEST_ERRORS.fetch };
  }
  if (!response?.ok) {
    const status = response?.status ?? 'unknown';
    // eslint-disable-next-line no-console
    console.warn('AEM image fetch returned non-OK status.', { href, status });
    return { error: INGEST_ERRORS.status(status) };
  }

  let blob;
  try {
    blob = await response.blob();
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('AEM image response could not be read.', { href, error });
    return { error: INGEST_ERRORS.body };
  }
  if (!blob?.size) {
    // eslint-disable-next-line no-console
    console.warn('AEM image response returned an empty body.', { href });
    return { error: INGEST_ERRORS.body };
  }

  const mimeType = normalizeMimeType(blob.type)
    || normalizeMimeType(response.headers?.get?.('content-type'));
  if (!SUPPORTED_IMAGE_TYPES.includes(mimeType)) {
    // eslint-disable-next-line no-console
    console.warn('AEM image MIME type is not supported.', { href, mimeType });
    return { error: INGEST_ERRORS.mimeType };
  }

  return { blob, mimeType };
}

/**
 * Fetches a selected remote image and uploads it to the Media Bus, preserving its display
 * name and alt text. Fails with an error instead of returning the raw external URL.
 * @param {object} options The ingestion request.
 * @param {{ parent: string, name: string, hlx6?: boolean }} options.details The form
 *   document's path details.
 * @param {{ href: string, name?: string, alt?: string }} options.selection The remote asset
 *   selection.
 * @param {Function} [options.fetchAsset] Fetches the selected image URL.
 * @param {Function} [options.upload] Posts the file body to a media path.
 * @param {Function} [options.refuseOversized] Checks the site's image size limit.
 * @returns {Promise<object>} The uploaded `href`, `name` and `alt`, an `error`, or
 *   `CANCELLED`.
 */
export async function ingestImage({
  details,
  selection,
  fetchAsset = fetch,
  upload,
  refuseOversized,
}) {
  const fetched = await fetchRemoteImage(selection.href, fetchAsset);
  if (fetched.error) {
    return { error: fetched.error };
  }

  const fileName = buildUploadFileName(selection, fetched.mimeType);
  const file = new File([fetched.blob], fileName, { type: fetched.mimeType });
  const uploaded = await uploadFile({ details, file, upload, refuseOversized });
  if (uploaded.cancelled || uploaded.error) {
    return uploaded;
  }

  return {
    href: uploaded.href,
    name: selection.name || uploaded.name,
    alt: selection.alt,
  };
}
