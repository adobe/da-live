import { SUPPORTED_IMAGE_TYPES } from '../../shared/constants.js';
import { ASSET_TYPES, findAssetType } from './asset-types.js';
import { CANCELLED, SOURCE_LABELS } from './constants.js';
import { ingestImage } from './ingest.js';
import { uploadFile } from './upload.js';

/** The identifiers of the asset sources, which the source menu reports on selection. */
const SOURCE_IDS = Object.freeze({ upload: 'upload', aemAssets: 'aem-assets' });

/** The names of the asset types authors can upload files for. */
const UPLOADABLE_ASSET_TYPE_NAMES = Object.freeze(ASSET_TYPES
  .filter(({ uploadable }) => uploadable)
  .map(({ name }) => name));

/**
 * Checks whether AEM Assets is configured to save images as external links.
 * @param {object} [repositoryConfig] The site's AEM Assets repository configuration.
 * @returns {boolean} Whether link mode is enabled.
 */
export function isExternalLinkMode(repositoryConfig) {
  // `editable-link` comes from `aem.assets.image.type=link` with `linkAsImage=true`.
  // Canvas shows it as an image, but the site publishes it as an external link without Media Bus.
  return repositoryConfig?.insertAsLink === true
    || repositoryConfig?.imageType === 'link'
    || repositoryConfig?.imageType === 'editable-link';
}

/**
 * Applies source decorators in order, left to right.
 * @param {object} source The base asset source.
 * @param {...Function} decorators Functions that wrap a source.
 * @returns {object} The decorated source.
 */
function decorateSource(source, ...decorators) {
  return decorators.reduce((wrapped, decorate) => decorate(wrapped), source);
}

/**
 * Creates a source decorator that cancels results arriving after the document changed.
 * @param {() => boolean} isCurrent Answers whether the document is still open.
 * @returns {(source: object) => object} The source decorator.
 */
export function withStaleGuard(isCurrent) {
  return (source) => ({
    ...source,
    select: async (request) => {
      const result = await source.select(request);
      return isCurrent() ? result : CANCELLED;
    },
  });
}

/**
 * Creates a source decorator that ingests uploadable external selections into the Media Bus.
 * @param {object} options The ingestion settings.
 * @param {object} options.details The form document's path details.
 * @param {Function} [options.ingest] Ingests a remote asset selection into the Media Bus.
 * @returns {(source: object) => object} The source decorator.
 */
export function withMediaBusIngestion({ details, ingest = ingestImage }) {
  return (source) => ({
    ...source,
    select: async (request) => {
      const result = await source.select(request);
      if (result?.cancelled || result?.error || !result?.href) {
        return result;
      }
      if (!findAssetType(request.assetType)?.uploadable) {
        return result;
      }
      return ingest({ details, selection: result });
    },
  });
}

/**
 * Creates the source that uploads a picked image to the document's media folder.
 * @param {object} options The source settings.
 * @param {object} options.details The form document's path details.
 * @returns {object} The Upload source.
 */
function uploadSource({ details }) {
  return {
    id: SOURCE_IDS.upload,
    label: SOURCE_LABELS.upload,
    assetTypes: UPLOADABLE_ASSET_TYPE_NAMES,
    fileTypes: SUPPORTED_IMAGE_TYPES,
    select: ({ file }) => uploadFile({ details, file }),
  };
}

/**
 * Creates the source that selects an asset in the AEM Assets selector.
 * @param {object} options The source settings.
 * @param {object} options.repositoryConfig The site's AEM Assets repository configuration.
 * @returns {object} The AEM Assets source.
 */
function aemAssetsSource({ repositoryConfig }) {
  return {
    id: SOURCE_IDS.aemAssets,
    label: SOURCE_LABELS.aemAssets,
    select: async ({ assetType }) => {
      const { selectAemAsset } = await import('./aem-selector.js');
      const imagesOnly = findAssetType(assetType)?.aemSelectsImagesOnly ?? false;
      return selectAemAsset({ repositoryConfig, imagesOnly });
    },
  };
}

/**
 * Creates the sources an asset field selects from. AEM Assets is offered only when the
 * site has a repository configuration.
 * @param {object} options The sources settings.
 * @param {object} options.details The form document's path details.
 * @param {object} [options.repositoryConfig] The site's AEM Assets repository
 *   configuration.
 * @param {() => boolean} options.isCurrent Answers whether the document is still open.
 * @returns {object[]} The sources, each with an `id`, a `label` and a `select` function.
 */
export function createAssetSources({ details, repositoryConfig, isCurrent }) {
  const staleGuard = withStaleGuard(isCurrent);
  const sources = [decorateSource(uploadSource({ details }), staleGuard)];

  if (repositoryConfig) {
    const decorators = [staleGuard];
    // Helix 6 saves native JSON without server-side HTML image ingestion, so non-link
    // AEM images upload to the Media Bus when selected.
    if (details?.hlx6 === true && !isExternalLinkMode(repositoryConfig)) {
      decorators.push(withMediaBusIngestion({ details }), staleGuard);
    }
    sources.push(decorateSource(aemAssetsSource({ repositoryConfig }), ...decorators));
  }

  return sources;
}
