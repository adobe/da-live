import { getNx2Api } from '../../../scripts/utils.js';
import { SUPPORTED_IMAGE_TYPES } from '../../shared/constants.js';
import { refuseOversizedImage } from '../../shared/image-upload.js';
import { CANCELLED } from './constants.js';

/** Matches file names that would escape or break the media path they are uploaded to. */
const INVALID_FILE_NAME = /[/\\?#]|^\.{1,2}$/;

/** The errors an upload reports to the author. */
const UPLOAD_ERRORS = Object.freeze({
  document: 'The form document path is unavailable for upload.',
  emptyFile: 'The selected file is empty.',
  fileName: 'The file name is invalid.',
  fileType: 'This file type cannot be uploaded here.',
  response: 'The upload did not return a usable file URL.',
  status: (status) => `Upload failed with status ${status}.`,
  upload: 'The upload failed.',
});

/**
 * Checks whether a file name can be uploaded without changing the media path.
 * @param {string} [fileName] The name of the picked file.
 * @returns {boolean} Whether the name is safe to use as the last segment of a media path.
 */
export function isValidFileName(fileName) {
  return !!fileName && !INVALID_FILE_NAME.test(fileName);
}

/**
 * Builds the media path Canvas uploads to, a hidden folder named after the document.
 * @param {object} options The document and file names.
 * @param {string} options.parent The document's folder, `/org/site/dir`.
 * @param {string} options.name The document's name without its extension.
 * @param {string} options.fileName The name of the uploaded file.
 * @returns {string} The media path.
 */
function mediaPathOf({ parent, name, fileName }) {
  return `${parent}/.${name}/${fileName}`;
}

/**
 * Uploads a file through the nx2 source API.
 * @param {string} path The media path.
 * @param {{ body: File }} options The request options.
 * @returns {Promise<Response>} The upload response.
 */
async function uploadMedia(path, options) {
  const { source } = await getNx2Api();
  return source.uploadMedia(path, options);
}

/**
 * Reads the URL of the uploaded file from an upload response.
 * @param {Response} response The upload response.
 * @returns {Promise<string|undefined>} The content URL, or undefined for an unreadable body.
 */
async function readContentUrl(response) {
  const json = await response.json().catch(() => undefined);
  return json?.source?.contentUrl;
}

/**
 * Uploads an image to the document's media folder, including the Canvas size limit check.
 * @param {object} options The upload request.
 * @param {{ parent: string, name: string }} options.details The form document's path details.
 * @param {File} options.file The picked file.
 * @param {Function} [options.upload] Posts the file body to a media path.
 * @param {Function} [options.refuseOversized] Shows the size limit toast and answers whether
 *   the file is too large.
 * @returns {Promise<object>} The uploaded `href` and `name`, an `error`, or `CANCELLED` once
 *   the size limit toast has been shown.
 */
export async function uploadFile({
  details,
  file,
  upload = uploadMedia,
  refuseOversized = refuseOversizedImage,
}) {
  if (!SUPPORTED_IMAGE_TYPES.includes(file?.type)) {
    return { error: UPLOAD_ERRORS.fileType };
  }

  const { parent, name } = details ?? {};
  if (!parent || !name) {
    return { error: UPLOAD_ERRORS.document };
  }
  if (!isValidFileName(file.name)) {
    return { error: UPLOAD_ERRORS.fileName };
  }
  if (!file.size) {
    return { error: UPLOAD_ERRORS.emptyFile };
  }
  if (await refuseOversized(file.size, parent)) {
    return CANCELLED;
  }

  const mediaPath = mediaPathOf({ parent, name, fileName: file.name });
  let response;
  try {
    response = await upload(mediaPath, { body: file });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('Media Bus upload failed.', { mediaPath, error });
    return { error: UPLOAD_ERRORS.upload };
  }
  if (!response?.ok) {
    const status = response?.status ?? 'unknown';
    // eslint-disable-next-line no-console
    console.warn('Media Bus upload returned non-OK status.', { mediaPath, status });
    return { error: UPLOAD_ERRORS.status(status) };
  }

  const href = await readContentUrl(response);
  if (!href) {
    return { error: UPLOAD_ERRORS.response };
  }
  return { href, name: file.name };
}
