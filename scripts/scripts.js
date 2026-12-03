/*
 * Copyright 2022 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */

import { initIms } from '../blocks/shared/utils.js';
import { setNx, nxJS, nxCSS } from './utils.js';

if (window.trustedTypes && window.trustedTypes.createPolicy) {
  const innerTT = window.trustedTypes.createPolicy('tt-inner', {
    // avoid stack overflow
    createHTML: (s) => s,
  });

  window.trustedTypes.createPolicy('default', {
    createHTML: (input, type, sink) => {
      let processedInput = input;
      if (/srcdoc\s*=/i.test(processedInput)) {
        const doc = new DOMParser().parseFromString(innerTT.createHTML(processedInput), 'text/html');
        const iframes = doc.querySelectorAll('iframe[srcdoc]');
        if (iframes.length) {
          iframes.forEach((el) => el.removeAttribute('srcdoc'));
          processedInput = doc.body.innerHTML;
        }
      }
      if (sink.includes('createContextualFragment') || sink.includes('Document write')) {
        const doc = new DOMParser().parseFromString(innerTT.createHTML(processedInput), 'text/html');
        doc.querySelectorAll('script').forEach((el) => el.remove());
        processedInput = doc.body.innerHTML;
      }
      return processedInput;
    },
    createScriptURL: (input) => input,
    createScript: (input) => input,
  });
}

export function decorateArea({ area = document } = {}) {
  // Find all dark & light images
  const lcpImgs = [...area.querySelectorAll('[alt="light"], [alt="dark"]')].filter((img) => {
    const pic = img.parentElement;
    const parent = img.alt === 'light' ? img.closest('.light-scheme') : img.closest('.dark-scheme');
    pic.dataset.scheme = img.alt;
    img.alt = '';
    return !!parent;
  });

  // If browsing with a hash, skip LCP detection
  if (window.location.hash && area.querySelector('.browse')) return;

  // Only pick the first image from all found
  const img = lcpImgs[0] || area.querySelector('img');
  if (!img) return;

  img.removeAttribute('loading');
  img.fetchPriority = 'high';
}

// Where to load NX
const nx = setNx('/nx');
const nx2 = nx.endsWith('nx2');
const { loadArea, setConfig, getColorScheme } = await import(`${nx}${nxJS}`);

// Set color scheme once
document.body.classList.add(getColorScheme());

// Load NX styles
const link = document.createElement('link');
link.setAttribute('rel', 'stylesheet');
link.setAttribute('href', `${nx}${nxCSS}`);
document.head.appendChild(link);

const EW_ORIGINS = {
  dev: 'http://localhost:3001',
  stage: 'https://main--ew-extensions--adobe-rnd.aem.page',
  prod: 'https://main--ew-extensions--adobe-rnd.aem.live',
};

const ewEnv = (() => {
  const { host } = window.location;
  if (host.includes('local')) return 'dev';
  if (host.includes('.aem.')) return 'stage';
  return 'prod';
})();

const CONFIG = {
  hostnames: ['da.live', 'da.page'],
  codeBase: import.meta.url.replace('/scripts/scripts.js', ''),
  providers: { da: window.location.origin, ew: EW_ORIGINS[ewEnv] },
  decorateArea,
  imsClientId: 'darkalley',
  imsScope: 'ab.manage,AdobeID,gnav,openid,org.read,read_organizations,session,aem.frontend.all,additional_info.ownerOrg,additional_info.projectedProductContext,account_cluster.read',
};

export default async function loadPage() {
  if (!nx2) {
    // pin to light scheme
    document.body.classList.remove('light-scheme', 'dark-scheme');
    document.body.classList.add('light-scheme');
  }

  const { hash } = window.location;
  const hadAccessToken = hash.includes('access_token=');
  const isImsCallback = hadAccessToken || hash.includes('old_hash=');

  const imsReady = initIms();
  await setConfig(CONFIG);

  if (isImsCallback) {
    await imsReady;
    if (!hadAccessToken) {
      // User explicitly signed out — redirect to home
      window.location.replace('/');
      return;
    }
  }

  await loadArea();
}

loadPage();
