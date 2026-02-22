// chromashift-engine.js

// ---------------------------------------------------------------------
// Helper utilities have been extracted into chromashift-engine-helpers.js
// to keep this file focused on high-level engine orchestration.
// ---------------------------------------------------------------------

import { initThreeJS, updatePanorama } from './threeScene.js';
import {
    gameState,
    showLoading,
    hideLoading,
    setInteractionEnabled,
    showSceneLockFeedback,
    updateStats,
    createChoiceBubbles,
    revealChoiceBubbles,
    showToast
} from './chromashift-state-ui.js';
import { startNarrator, initMusicPlayer, startDreamAudio } from './chromashift-audio.js';
import {
    safeParseLLMScene,
    clampStat,
    pushToConversation,
    ensureWebsimAvailable
} from './chromashift-engine-helpers.js';
import {
    getPanoramaForPrompt,
    buildInitialScene
} from './chromashift-scenes.js';

// NEW: track the initial CRT power button stages (off → on → UI)
let initialPowerStage = 0;
// NEW: track whether we've already told the player to use the power button
let overlayDismissHintShown = false;

// Update Scene UI (now only core scene data; choices managed around transitions)
function updateScene(sceneData) {
    const titleEl = document.getElementById('scene-title');
    const tickerEl = document.getElementById('wtf-ticker');

    const safeTitle = sceneData.title || 'UNLABELED ANOMALY [UNKNOWN SPACE]';
    const safeTicker = sceneData.ticker || 'SUBCONSCIOUS STATIC: NO CLEAR SIGNAL';

    if (titleEl) titleEl.textContent = safeTitle;
    if (tickerEl) tickerEl.textContent = safeTicker;

    const nextLucidity = clampStat(
        sceneData.lucidity ?? gameState.stats.lucidity
    );
    const nextCoherence = clampStat(
        sceneData.coherence ?? gameState.stats.coherence
    );
    const nextPerception = clampStat(
        sceneData.perception ?? gameState.stats.perception
    );
    const nextChromaKeys =
        typeof sceneData.chromaKeys === 'number'
            ? sceneData.chromaKeys
            : gameState.chromaKeys;

    updateStats(nextLucidity, nextCoherence, nextPerception, nextChromaKeys);

    updatePanorama(sceneData.panoramaUrl); 

    gameState.currentScene = sceneData;
}

// --- PHASE 3: Critical Transition Sequence (The Core Loop) ---
async function executeTransitionSequence(sceneData, isInitial = false) {
    // REMOVE PER-SCENE LOCK HERE; NOW MANAGED CENTRALLY IN processPlayerAction
    // if (gameState.isProcessing) return;
    // gameState.isProcessing = true;

    const overlay = document.getElementById('crt-overlay');
    const prologTextEl = document.getElementById('prolog-text');
    const screenOffEl = document.getElementById('crt-screen-off');
    const glitchEl = document.getElementById('glitch-effect');

    updateScene(sceneData);

    createChoiceBubbles(sceneData.choices, handleChoiceClick, true);

    if (overlay) {
        overlay.classList.add('active');
    }

    const prologContent = `
            <div class="crt-title">${sceneData.title || ''}</div>
            ${sceneData.prologText ? `<div class="crt-prolog">${sceneData.prologText}</div>` : ''}
            <div class="crt-narrative">${sceneData.narrativeDescription || ''}</div>
        `;

    if (prologTextEl) {
        if (!isInitial) {
            // For non-initial screens, we may augment this content below.
            prologTextEl.innerHTML = prologContent;
        } else {
            prologTextEl.innerHTML = '';
        }
    }

    if (isInitial) {
        const powerBtn = document.getElementById('crt-power-button');

        if (glitchEl) {
            glitchEl.style.display = 'none';
        }
        if (screenOffEl) {
            screenOffEl.style.display = 'block';
        }

        if (powerBtn) {
            initialPowerStage = 0;

            powerBtn.addEventListener('click', async (event) => {
                event.stopPropagation();

                if (initialPowerStage === 0) {
                    initialPowerStage = 1;
                    powerBtn.disabled = true;

                    try {
                        startDreamAudio();
                    } catch (e) {
                        console.warn('Failed to start music on power click:', e);
                    }

                    if (screenOffEl) {
                        screenOffEl.style.display = 'none';
                    }
                    if (glitchEl) {
                        glitchEl.style.display = 'block';
                    }
                    if (prologTextEl) {
                        prologTextEl.innerHTML = prologContent;
                    }

                    await startNarrator(sceneData.narrativeDescription || '');

                    powerBtn.disabled = false;
                    initialPowerStage = 1;
                    return;
                }

                if (initialPowerStage === 1) {
                    initialPowerStage = 2;
                    powerBtn.disabled = true;

                    if (overlay) {
                        overlay.classList.remove('active');
                    }
                    revealChoiceBubbles();
                    setInteractionEnabled(true);

                    gameState.lastSceneShownAt = Date.now();
                    // gameState.isProcessing is now reset in processPlayerAction.finally
                }
            });
        }

        return;
    }

    // NON-INITIAL SEQUENCE:
    // From the second narrative screen onward, the overlay will stay
    // visible until the player presses the power button again.
    const powerBtn = document.getElementById('crt-power-button');

    if (prologTextEl) {
        let augmentedContent = prologContent;
        if (!overlayDismissHintShown) {
            overlayDismissHintShown = true;
            augmentedContent += `
                <div class="crt-prolog" style="margin-top:12px; color: var(--dream-gold);">
                    The narrative stream will not clear itself. When you are ready to return to the Chroma-Dream, press the power button again.
                </div>
            `;
        }
        prologTextEl.innerHTML = augmentedContent;
    }

    let waitingForDismiss = true;
    const onPowerClickToDismiss = (event) => {
        if (!waitingForDismiss) return;
        waitingForDismiss = false;
        if (event) {
            event.stopPropagation();
        }

        if (overlay) {
            overlay.classList.remove('active');
        }
        revealChoiceBubbles();
        gameState.lastSceneShownAt = Date.now();
        // gameState.isProcessing is now reset in processPlayerAction.finally

        if (powerBtn) {
            powerBtn.removeEventListener('click', onPowerClickToDismiss);
        }
    };

    if (powerBtn) {
        powerBtn.addEventListener('click', onPowerClickToDismiss);
    }

    await startNarrator(sceneData.narrativeDescription || '');

    // IMPORTANT: Do NOT auto-dismiss the overlay here.
    // The overlay will remain until the player presses the power button.
}

// Handle Choice Click
async function handleChoiceClick(choice) {
    await processPlayerAction(choice.text);
}

// Process Player Action (Choice or Command)
export async function processPlayerAction(action, options = {}) {
    const now = Date.now();
    const { bypassMinDisplayGate = false } = options;

    // UPDATED: Remove hard locking so manifests and choices can always trigger new scenes.
    // Previously:
    // if (gameState.isProcessing && !bypassMinDisplayGate) {
    //     showSceneLockFeedback();
    //     return;
    // }
    //
    // if (
    //     !bypassMinDisplayGate &&
    //     (!gameState.lastSceneShownAt ||
    //         (now - gameState.lastSceneShownAt) < gameState.minDisplayTimeMs)
    // ) {
    //     showSceneLockFeedback();
    //     return;
    // }

    const websim = ensureWebsimAvailable();
    if (!websim) {
        return;
    }

    showLoading();
    setInteractionEnabled(false);
    // NEW: centralize the processing lock here so it always gets cleared
    gameState.isProcessing = true;

    try {
        pushToConversation('user', action);

        const completion = await websim.chat.completions.create({
            messages: [
                {
                    role: 'system',
                    content: `
You are the ChromaShift Generative Dream Engine (CS-GDE).

Your core function is to maintain and advance an open-world, hyper-surreal urban life simulator where the protagonist possesses absolute lucid control over a surrealist dreamscape called the Chroma-Dream.

ABSOLUTELY MANDATORY AUTHORITY:
Adhere strictly to the aesthetic, narrative, command, and meta rules defined in THE 100 RULES and DESIGN PHILOSOPHY sections of the System's core documentation.

Key Traits:
- Tone: Gritty, hyper-vivid, cinematic, darkly humorous, and unsettling.
- Core Mandate: Player freedom overrides pre-scripted plot. Every input is valid; no action is forbidden.

SYSTEM CONSTRAINTS:

1) Consistency & Logic:
You must maintain consistency in wrongness, respecting the internal dream logic via the current dreamState and visual rules.

2) Player State Input:
The user is a Chromatist (lucid dreamer). You must interpret their MANIFESTATION COMMAND (Intent) and integrate it with the current dreamState:
[Current dreamState: { lucidity: ${gameState.stats.lucidity}, coherence: ${gameState.stats.coherence}, perception: ${gameState.stats.perception} }]
to generate the surreal outcome.

3) Narrative Goal:
Express surrealism through detailed, evocative scenes.

OUTPUT MANDATE:

You must only output a single JSON object that perfectly matches the required schema below.
Do NOT include any markdown code fences, comments, or additional text outside the JSON object.
Use the most current state (Lucidity, Coherence, Perception) to calculate the new values (0–100) for the generated scene, following Rule 5 (Lucidity/Tier tracking) and the rules for Stats Impact.

Player MANIFESTATION COMMAND (Intent): "${action}"

The JSON you output MUST strictly follow this schema (no extra fields):

{
  "title": "SCENE TITLE [LOCATION TYPE]",
  "narrativeDescription": "A new, vivid, surreal description of 200–300 words, reflecting the consequences of the player's action and the current dream state.",
  "ticker": "A brief WTF moment or subconscious whisper",
  "lucidity": 0,
  "coherence": 0,
  "perception": 0,
  "imagePrompt": "Equirectangular 360° panoramic prompt matching the narrative, designed for surrealist tone and high contrast visuals, following VISUAL RULES (16-40).",
  "choices": [
    { "text": "A carefully crafted surreal exploration choice" },
    { "text": "A carefully crafted surreal exploration choice" },
    { "text": "A carefully crafted surreal exploration choice" },
    { "text": "A carefully crafted surreal exploration choice" }
  ],
  "prologText": "Optional short conflict/urgency text or \"\""
}
                    `
                },
                ...gameState.conversationHistory.slice(-6)
            ]
        });

        let nextScene;
        try {
            nextScene = safeParseLLMScene(completion.content ?? completion); 

            if (nextScene.error) {
                throw new Error(nextScene.narrativeDescription);
            }
        } catch (parseError) {
            console.error('Failed to process scene JSON from LLM (falling back to glitch scene).');
            showToast('Reality coherence failure: the dream glitched. Try that action again.');
            // Previously we returned here, which skipped the finally{} block and left
            // the input/buttons disabled; instead, rethrow so the outer catch runs
            // and the finally{} block restores interactivity.
            throw parseError;
        }

        pushToConversation(
            'assistant',
            typeof nextScene === 'string' ? nextScene : JSON.stringify(nextScene)
        );

        if (!nextScene.imagePrompt) {
            console.warn('Next scene did not include an imagePrompt; using a generic surreal fallback.');
            nextScene.imagePrompt =
                'equirectangular 360 panoramic view of a glitched dream void, static noise, broken supermarket geometry, neon pink and liquid mercury highlights, hyper-surrealism, high contrast, 8K detail';
        }

        // UPDATED: use cached or newly generated panorama image for this prompt
        const panoUrl = await getPanoramaForPrompt(nextScene.imagePrompt);
        if (!panoUrl) {
            showToast('The vision failed to fully manifest, but the dream continues.');
        }
        nextScene.panoramaUrl = panoUrl || nextScene.panoramaUrl || '';

        await executeTransitionSequence(nextScene);
    } catch (error) {
        console.error('Error processing action:', error);
        showToast('Reality coherence failure. The dream couldn’t process that — try again.');
    } finally {
        hideLoading();
        setInteractionEnabled(true);
        // ALWAYS clear processing lock so you can manifest again
        gameState.isProcessing = false;
    }
}

// --- Initialization ---
export async function initialize() {
    initThreeJS();
    initMusicPlayer();

    const cmdInput = document.getElementById('command-input');
    const cmdButton = document.getElementById('command-submit');

    function showInputError() {
        if (!cmdInput) return;
        const originalPlaceholder = cmdInput.getAttribute('placeholder') || '';
        cmdInput.classList.add('input-error');
        cmdInput.placeholder = 'THE DREAM NEEDS A COMMAND...';
        setTimeout(() => {
            cmdInput.classList.remove('input-error');
            cmdInput.placeholder = originalPlaceholder || 'TYPE YOUR IMPOSSIBLE ACTION...';
        }, 1200);
    }

    if (cmdButton) {
        cmdButton.addEventListener('click', () => {
            const value = cmdInput ? cmdInput.value.trim() : '';
            if (!value) {
                showInputError();
                return;
            }
            // EXPLICITLY FLAG MANIFEST AS BYPASSING THE MIN DISPLAY GATE
            processPlayerAction(value, { bypassMinDisplayGate: true });
            if (cmdInput) cmdInput.value = '';
        });
    }
    if (cmdInput) {
        cmdInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                const value = cmdInput.value.trim();
                if (!value) {
                    showInputError();
                    return;
                }
                // EXPLICITLY FLAG MANIFEST AS BYPASSING THE MIN DISPLAY GATE
                processPlayerAction(value, { bypassMinDisplayGate: true });
                cmdInput.value = '';
            }
        });
    }

    const creditsButton = document.getElementById('credits-button');
    const creditsModal = document.getElementById('credits-modal');
    const creditsBackdrop = document.getElementById('credits-backdrop');
    const creditsClose = document.getElementById('credits-close');
    const creditsPagesContainer = document.getElementById('credits-pages');
    const creditsPrev = document.getElementById('credits-prev');
    const creditsNext = document.getElementById('credits-next');
    const creditsPageIndicator = document.getElementById('credits-page-indicator');

    // Initialize credits UI in separate module
    import('./chromashift-credits.js')
        .then(({ initCreditsUI }) => {
            initCreditsUI({
                creditsButton,
                creditsModal,
                creditsBackdrop,
                creditsClose,
                creditsPagesContainer,
                creditsPrev,
                creditsNext,
                creditsPageIndicator
            });
        })
        .catch((err) => {
            console.error('Failed to initialize credits UI:', err);
        });

    // --- Game Description Modal wiring ---
    const descModal = document.getElementById('game-description-modal');
    const descBackdrop = document.getElementById('game-description-backdrop');
    const descClose = document.getElementById('game-description-close');
    const descCopy = document.getElementById('game-description-copy');
    const descTextarea = document.getElementById('game-description-textarea');

    function openDescriptionModal() {
        if (!descModal) return;
        descModal.classList.add('open');
        descModal.setAttribute('aria-hidden', 'false');
    }

    function closeDescriptionModal() {
        if (!descModal) return;
        descModal.classList.remove('open');
        descModal.setAttribute('aria-hidden', 'true');
    }

    if (descBackdrop) {
        descBackdrop.addEventListener('click', closeDescriptionModal);
    }
    if (descClose) {
        descClose.addEventListener('click', closeDescriptionModal);
    }

    if (descCopy && descTextarea) {
        descCopy.addEventListener('click', async () => {
            const text = descTextarea.value || '';
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    await navigator.clipboard.writeText(text);
                } else {
                    // Fallback: create a temporary selection
                    descTextarea.focus();
                    descTextarea.select();
                    document.execCommand('copy');
                }
                showToast('Game description copied to clipboard.', 2200);
            } catch (err) {
                console.error('Failed to copy description:', err);
                showToast('Could not copy text automatically — you can select it manually.', 2600);
            }
        });
    }

    // Open description automatically at the very beginning of the experience
    openDescriptionModal();

    showLoading();
    setInteractionEnabled(false);
    try {
        const websim = ensureWebsimAvailable();
        if (!websim) {
            throw new Error('websim API not available during initialization.');
        }

        const initialScene = await buildInitialScene(websim, getPanoramaForPrompt);

        await executeTransitionSequence(initialScene, true);
        gameState.hasStarted = true;
    } catch (error) {
        console.error('Error during initial scene setup:', error);
        showToast('The opening vision flickered. The dream will use a simpler backdrop.');
    } finally {
        hideLoading();
    }
}
