// chromashift-scenes.js
// Shared scene helpers: panorama generation/cache and initial scene construction.

import { showLoading, hideLoading, showToast } from './chromashift-state-ui.js';
import { ensureWebsimAvailable } from './chromashift-engine-helpers.js';

// in-memory cache for generated panorama images keyed by imagePrompt
const imageCache = new Map();

/**
 * Fetch or reuse a panorama image for a given prompt.
 * Keeps the heavy imageGen logic out of the main engine file.
 */
export async function getPanoramaForPrompt(imagePrompt) {
    if (!imagePrompt) return null;

    const websim = ensureWebsimAvailable();
    if (!websim) return null;

    if (imageCache.has(imagePrompt)) {
        return imageCache.get(imagePrompt);
    }

    showLoading();
    try {
        const imageResult = await websim.imageGen({
            prompt: imagePrompt,
            width: 1600,
            height: 900
        });

        if (imageResult && imageResult.url) {
            imageCache.set(imagePrompt, imageResult.url);
            return imageResult.url;
        }
    } catch (err) {
        console.error('Error generating panorama image for prompt:', err);
        showToast('The dream struggled to render the scene. A lower-fidelity vision appears instead.');
    } finally {
        hideLoading();
    }

    return null;
}

/**
 * Build the initial living room scene and attach its first panorama.
 */
export async function buildInitialScene(websim, panoHelper = getPanoramaForPrompt) {
    const initialScene = {
        title: 'THE LIVING ROOM [STATIC INTRUSION]',
        narrativeDescription:
            'Narrative Description: You are sitting in your familiar, slightly worn living room. The large CRT television in front of you glows with violent static, pulsing the room\'s colors with neon corruption. The static screams, not with sound, but with pure, intrusive thought: \"The quest for the Chroma Award has commenced.\" The Chroma Award is the final prize of consciousness. To begin, you must first gather the tools of lucidity. Escape the mundane, and the Chroma-Dream will open before you. Your first Chroma-Key awaits.',
        ticker: 'STATIC WARNING: THE TELEVISION KNOWS YOU ARE AWAKE',
        lucidity: 50,
        coherence: 30,
        perception: 75,
        prologText:
            'The dream\'s REALITY COHERENCE is failing rapidly. The anomaly has triggered a 20-SECOND PROTOCOL FAILURE. Act before the countdown hits zero, or you will be ejected from the Chroma-Dream forever. ACT NOW!',
        choices: [
            { text: 'Turn off the television' },
            { text: 'Walk out the front door' },
            { text: 'Examine the glitching CRT closely' },
            { text: 'Check the oldest item in the room' }
        ]
    };

    // Build an explicit prompt for the initial panorama
    const initialPrompt = `${initialScene.narrativeDescription} -- equirectangular 360° panoramic image, hyper-surrealism, impossible geometry, high-brightness, photorealistic living room interior, CRT television with violent static, surreal dreamlike atmosphere.`;

    const panoUrl = await panoHelper(initialPrompt);
    if (panoUrl) {
        initialScene.panoramaUrl = panoUrl;
    } else {
        console.warn('Falling back: no panorama URL generated for initial scene.');
    }

    return initialScene;
}