/**
 * Pro workbench product copy.
 *
 * This map is shared by i18next (see `live.ts`) and hook-free presentation
 * helpers, which is why it is TypeScript and not one more locale JSON: the
 * presentation table (`components/workbench/chat/tool-presentation.ts`), the
 * progress captions and the session store are pure functions with no hook to
 * read a language from, so they take a translator and this module can build one
 * synchronously.
 *
 * Two locales are written here — `workbenchEn` is the shape every other locale
 * is checked against, `workbenchZh` is its Chinese twin — and the remaining ten
 * are JSON overlays in `workbench-locales/`, merged by `workbenchResourceFor`
 * with English (or, for `zh-TW`, Simplified) underneath. So an untranslated key
 * degrades to a readable sentence rather than to `workbench.tool.label.x`, and
 * `tests/workbench/workbench-i18n.test.ts` holds the ten to the shape.
 */
import workbenchArSA from './workbench-locales/ar-SA.json' with { type: 'json' };
import workbenchDeDE from './workbench-locales/de-DE.json' with { type: 'json' };
import workbenchEsMX from './workbench-locales/es-MX.json' with { type: 'json' };
import workbenchFrFR from './workbench-locales/fr-FR.json' with { type: 'json' };
import workbenchJaJP from './workbench-locales/ja-JP.json' with { type: 'json' };
import workbenchKoKR from './workbench-locales/ko-KR.json' with { type: 'json' };
import workbenchPtBR from './workbench-locales/pt-BR.json' with { type: 'json' };
import workbenchRuRU from './workbench-locales/ru-RU.json' with { type: 'json' };
import workbenchViVN from './workbench-locales/vi-VN.json' with { type: 'json' };
import workbenchZhTW from './workbench-locales/zh-TW.json' with { type: 'json' };

export const workbenchEn = {
  permission: {
    title: 'Approval needed',
    description: 'The agent wants to use a tool that can affect the local workspace.',
    allow: 'Allow once',
    deny: 'Deny',
    risk: 'Risk',
    denied: 'This request was denied.',
    stale: 'This approval request is no longer active.',
  },
  tasks: {
    progress: 'Work progress',
    background: 'Background tasks',
    pending: 'Pending',
    in_progress: 'In progress',
    running: 'Running',
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Cancelled',
    exhausted: 'Budget reached',
    orphaned: 'Interrupted · review needed',
    files: 'Changed files',
    checks: 'Checks',
    inspect: 'Ask for review',
    stop: 'Ask to stop',
    inspectRequest: 'Check task {{id}} and its results. Report what is done and what remains. Do not restart it.',
    stopRequest: 'Stop only background task {{id}} and confirm its status. Keep other tasks running.',
    delegate: 'Delegate task',
    update: 'Update task',
    code: 'Run script',
  },
  common: {
    loading: 'Loading',
    send: 'Send',
    backToWorkspace: 'Back to workspace',
  },
  launch: {
    createFailed: 'Could not create the task. Please try again.',
    unknownSkill: 'That skill is no longer available. Retrying without it.',
  },
  chat: {
    stopFailed: 'Could not stop. Please try again.',
    sendFailed: 'Could not send. Please try again.',
    elementRefsNotAccepted: 'The server is temporarily unavailable. Please try again shortly.',
    jumpToBottom: 'Jump to bottom',
    interruptPlaceholder: 'Add a note, then press Enter to send',
    continuePlaceholder: 'Say what to do next, then press Enter to send',
    contextBlockedPlaceholder:
      'This conversation reached its length limit; start a new chat to continue',
    refsNeedInstruction: 'Type an instruction for the selected elements',
    stopping: 'Stopping…',
    stoppingAria: 'Stopping',
    stop: 'Stop this build',
    queued: 'In the queue — it starts on its own when a slot frees up',
    queuedPlaceholder: 'Waiting in the queue — add a note, then press Enter',
    cancelQueued: 'Cancel this request',
    waiting: 'Processing',
    copyReply: 'Copy reply',
    copied: 'Copied',
    emptyTitle: 'Start a new conversation',
    emptyHint: 'Describe the change you want, or use @ to name a classroom',
  },
  question: {
    waiting: 'Waiting for your answer',
    answered: 'Answered',
    revive: 'Return to answer form',
    multiHint: 'Select any that apply, then choose “Confirm”',
    other: 'Other…',
    keyHint: '↑↓ Select · Enter Confirm',
    placeholder: 'Write your answer',
    confirm: 'Confirm',
    submit: 'Submit',
    dismiss: 'Collapse',
    recommended: 'Recommended',
    autoConfirm: 'Auto-confirm',
    autoConfirmed: 'Auto-selected the recommended option — you can change it anytime',
    showDetails: 'Show more',
    hideDetails: 'Show less',
    orAnswerInChat: 'You can also answer in the chat',
    /**
     * The transcript row while this question owns the composer: the form below
     * already shows the question and its options, so the row says where the
     * answer goes instead of repeating them.
     */
    inFormBelow: 'Answer it in the form below',
    inPreview: 'Answer it in the preview',
    /**
     * How several picked labels become one message. It ends up in the user's own
     * bubble, so it follows the language of the surface: a CJK enumeration
     * comma in Chinese, "A, B" everywhere else.
     */
    multiAnswerSeparator: ', ',
  },
  material: {
    remove: 'Remove {{name}}',
    removeFailed: 'Remove failed upload',
    uploadFailed: 'Could not upload {{name}}. Please try again.',
    fileTooLarge: 'File too large. Compress or split the file and try again.',
    fileTooLargeWithLimit: 'File too large. Please select a file no larger than {{limit}} MB.',
    unsupportedType: 'Unsupported file type. Please choose a supported file.',
    quotaExceeded: 'Material upload limit reached.',
    storageFull: 'Storage is full. This material could not be uploaded.',
    uploadFailedShort: 'Upload failed',
    uploadInterrupted: 'Upload interrupted',
    parseFailedSendable: '{{reason}} · still sendable',
    briefTooLargeWithLimit: 'Over the {{limit}} MB limit',
    briefTooLarge: 'File too large',
    briefUnsupportedType: 'Unsupported file type',
    briefQuotaExceeded: 'Upload limit reached',
    briefStorageFull: 'Storage is full',
    parseFailedBrief: 'Parse failed · still sendable',
    retryFailed: 'Could not start parsing again. Please try again.',
    kind: {
      pdf: 'PDF',
      document: 'Document',
      slides: 'Slides',
      sheet: 'Spreadsheet',
      image: 'Image',
      audio: 'Audio',
      video: 'Video',
      text: 'Text',
      other: 'File',
    },
    attachmentsLabel: 'Attachments to send',
    parsing: 'Parsing',
    transcribing: 'Transcribing',
    preview: 'Preview {{name}}',
    previewUploading: 'Uploading {{percent}}%. You can look now.',
    previewFailed: 'Not uploaded: {{reason}}',
    retryUpload: 'Retry {{name}}',
    retryParse: 'Re-parse',
    retryParseNamed: 'Re-parse {{name}}',
    capRefused:
      'Nothing was added: a message can carry up to {{max}} attachments, and there is room for {{room}} more ({{count}} picked).',
    dismissNotice: 'Got it',
    blockedUploading: 'Files still uploading: {{count}}. You can send when they finish.',
    blockedFailed: 'Files that did not upload: {{count}}. Retry or remove them to send.',
    scrollForMore: 'Attachments: {{count}}. Scroll up to see them all.',
    dropHint: 'Drop to attach',
    dropSlotOne: '1 file',
    dropSlot: '{{count}} files',
    imagePosition: 'Image {{index}} of {{total}}',
    listSeparator: ', ',
    previousImage: 'Previous image',
    nextImage: 'Next image',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoomReset: 'Fit to screen',
    closePreview: 'Close preview',
  },
  /**
   * The installed skills, as the product names them.
   *
   * A built-in skill's `title:` frontmatter is its Chinese display name, and the
   * registry ships it to every locale — so the display name lives HERE, keyed by
   * the skill's own directory name (its `/handle`, the English contract that
   * never translates). The frontmatter stays the fallback: a user Skill has no
   * key, and neither does a built-in one whose copy has not landed yet.
   * `tests/workbench/workbench-i18n.test.ts` reconciles the skills directory
   * against this map, so a new built-in skill without a title here fails that
   * test rather than shipping one Chinese row in an English menu.
   *
   * `description` is the copy a teacher reads — one or two sentences on what the
   * skill does for them. It is deliberately NOT the SKILL.md `description:`:
   * that one is the model's selection contract (a dense field reference full of
   * handles, headings and JSON Pointer paths) and reads as machine notes on a
   * card. A user Skill has no key and keeps its author's own description; a
   * built-in one without copy here falls back to the frontmatter the same way
   * `title` does.
   */
  skill: {
    listFailed: 'Could not load the skill list',
    contentLoadFailed: 'Could not load the full Skill content',
    settings: {
      menuLabel: 'Skill settings',
      title: 'Skill settings',
      description:
        'Manage your skills: upload a zip to install one, download to share, remove what you no longer need.',
      upload: 'Upload skill',
      uploadZip: 'Upload a zip archive',
      uploadFolder: 'Upload a folder',
      errNotZip: 'Only zip archives can be uploaded',
      errNoSkillMdZip: 'No SKILL.md found in the archive',
      errNoSkillMdFolder: 'No SKILL.md found in the folder',
      errNoName: 'The SKILL.md frontmatter is missing a name',
      errDuplicate: 'A skill named {{name}} already exists; rename it and retry',
      errTimeout: 'The upload timed out; please retry',
      errRejected: 'The server rejected this upload',
      retry: 'Retry',
      mySkills: 'My skills',
      builtinSkills: 'Built-in skills',
      emptyMySkills:
        'No skills of your own yet — upload a zip, or ask the agent in a chat to create one from history.',
      newUpload: 'new',
      refsNote: '· {{count}} reference docs',
      downloadLabel: 'Download',
      removeLabel: 'Delete',
      removeConfirm: 'Delete this skill? It will no longer be available in chats.',
      cancel: 'Cancel',
      confirmDelete: 'Delete',
    },
    title: {
      'build-personal-skill': 'Build a personal Skill',
      'curriculum-planner': 'Series planning',
      'zone-of-proximal-development': 'Practice lesson (zone of proximal development)',
      'stage-dsl': 'Classroom document structure',
      'deep-interactive': 'Deep interactive',
      'data-analysis': 'Data analysis',
      'deep-research': 'Deep research',
      'fact-check': 'Fact Check',
      'feynman-learning': 'Feynman learning',
      'k12-core-literacy-planning': 'K-12 core-literacy design',
      'learning-to-learn': 'Learning to Learn',
      'long-form-sitting': 'Long-form lesson planning',
      'lecture-style': 'Masterclass lecture',
      'page-clone': 'Page clone',
      'pptx-import': 'PPT import',
      'ppt-workflow': 'Presentation creation',
      'slide-copy-editor': 'Slide text editing',
      'teaching-deck-architect': 'Lesson slide planning',
      'predict-observe-explain': 'Inquiry lesson (predict–observe–explain)',
      'pro-editing': 'Professional editing',
      'presentation-design': 'Presentation design',
      'slide-typography': 'Typography and composition',
      'slide-art-direction': 'Image art direction',
      'slide-evidence': 'Evidence and data',
      'slide-diagram': 'Explanatory diagrams',
      'slide-sequence': 'Sequencing and reveals',
      'slide-craft': 'Page design',
      'slide-dsl': 'Page data model',
      'social-emotional-learning': 'Social-emotional learning (SEL)',
      'spiral-curriculum': 'Spiral curriculum design',
      'stage-design': 'Classroom design',
      'style-clone': 'Deck style clone',
      'teacher-style-clone': 'Teacher style',
      'understanding-by-design': 'Understanding by Design (UbD)',
      vocational: 'Vocational training',
      'workshop-style': 'Interactive workshop',
      'curriculum-alignment': 'Curriculum alignment',
      'exam-authoring': 'Exam authoring',
      'homework-grading': 'Homework grading',
      'interactive-lab': '3D experiments and models',
      'interactive-inquiry': 'Interactive inquiry',
      'office-writing': 'Professional writing',
      'learning-diagnosis': 'Exercise diagnosis',
      'lesson-coach': 'Co-planning',
      'personalized-study': 'Personalized study',
      'science-explainer-video': 'Science explainer video',
      'science-formula-lab': 'Formulas and experiments',
      'teach-aloud': 'Live teaching',
      'teacher-style-distillation': 'Lesson analysis',
      'university-lesson-plan': 'University lesson plan',
    },
    /**
     * What one built-in skill does, in a sentence a teacher can act on.
     * Keyed by the same `/handle` as `title` above; see that map's comment for
     * why the SKILL.md description is not reused here.
     */
    description: {
      'build-personal-skill': 'Turn your past classrooms and chats into a reusable personal Skill.',
      'curriculum-alignment':
        'Align objectives, questions or materials to the curriculum standard, with sources and no invented codes.',
      'curriculum-planner':
        'Plan a multi-lesson series, confirm the full lesson list, then build it lesson by lesson in one folder.',
      'deep-interactive':
        'Courses where learners manipulate something on most pages: simulations, explorable figures, runnable code, 3D scenes.',
      'data-analysis':
        'Check the input, units, missing values and denominators before summarizing trends and limitations.',
      'deep-research':
        'Find and verify sources, compare evidence and cite findings in the requested format.',
      'exam-authoring':
        'Build tests from a two-way specification table, with answers, explanations, scoring and a coverage check.',
      'fact-check':
        'Verify claims against primary sources, explain discrepancies and cite supporting evidence.',
      'feynman-learning':
        'A Feynman cycle: explain first, expose the smallest gap, rebuild the explanation, then transfer it to a new case.',
      'homework-grading':
        'Grade homework and exams: fix the scoring points, locate each error cause, score by point and write usable comments.',
      'interactive-inquiry':
        'Build interactive diagrams, source comparisons or branching scenarios.',
      'office-writing': 'Draft and revise messages, minutes and reports for a specific audience.',
      'interactive-lab':
        'Build Three.js models, virtual experiments and disassemblable demonstrations for science and engineering lessons.',
      'k12-core-literacy-planning':
        'Design one K-12 lesson around authentic tasks and the 2022 curriculum standards, across subjects and stages.',
      'learning-diagnosis':
        'Solve and verify a problem, analyse a student answer, then give a step-by-step classroom explanation and variants.',
      'learning-to-learn':
        'Add learning strategies and metacognition to a subject lesson: retrieval, self-explanation, prediction, monitoring.',
      'lecture-style':
        'A lecture: dense pages, narration that builds an argument across real cases, and a few deliberate checkpoints.',
      'lesson-coach':
        'Co-plan one difficult point with the teacher: lesson plan, textbook analysis, dialogue, board work and activities.',
      'long-form-sitting':
        'Plan a 25–240 minute sitting as teaching modules, with page count and narration budgeted from its length.',
      'page-clone':
        'Make a new page inherit an existing page design: duplicate it, then rewrite each content slot.',
      'personalized-study':
        'Analyse one learner answer sheet, then design diagnostic checks, a study plan and tiered practice.',
      'ppt-workflow': 'Create a presentation from the brief and check the finished slides.',
      'slide-copy-editor': 'Edit slide titles and text for clarity while preserving the main ideas.',
      'teaching-deck-architect': 'Organize teaching goals into a sequence of slides and activities.',
      'pptx-import':
        'Append an uploaded .pptx to an existing classroom, keep its layout, check each page, then add narration and voice.',
      'predict-observe-explain':
        'Inquiry built on predict–observe–explain: commit to a prediction, observe the evidence, revise the explanation.',
      'pro-editing':
        'Revise, improve or restructure pages a course already has: fix a page, re-layout, repair a quiz, reorder the deck.',
      'science-explainer-video':
        'Plan science explainer videos: storyboard, narration and subtitles, or a shootable script when no video model exists.',
      'science-formula-lab':
        'Formula writing, derivation and checking, plus experiment plans: units, significant figures, controls and error analysis.',
      'presentation-design':
        'Choose a visual direction and combine specialists for each slide, from typography and art direction to evidence, diagrams and reveals.',
      'slide-typography':
        'Use type, scale, spacing and alignment to carry a slide. Compose original editorial, Swiss, poster, quiet reading or hybrid treatments for Chinese and multilingual decks.',
      'slide-art-direction':
        'Choose and direct photography, illustration, collage or reference-image reconstruction for a slide. Covers sourcing, image prompts, subject continuity and editable overlays.',
      'slide-evidence':
        'Design an evidence-led slide from a report, dataset or disputed claim. Decide what a comparison supports, choose a chart or table, and protect the meaning of the source.',
      'slide-diagram':
        'Explain a process, mechanism, decision, hierarchy or spatial relation using a slide diagram. Preserve exact relationships and editable annotations.',
      'slide-sequence':
        'Plan a live presentation, progressive disclosure or classroom decision. Control what is visible before and after a learner response and how playback survives a static export.',
      'slide-craft':
        'The design rules for one slide page: canvas geometry, type scale, contrast and spacing, applied when fixing a layout.',
      'slide-dsl':
        'Field-level reference for the slide DSL: canvas, theme, element fields and read_stage / patch_stage patching.',
      'social-emotional-learning':
        'Add SEL goals to a subject lesson: emotional awareness, self-management, empathy, collaboration, decisions.',
      'spiral-curriculum':
        'Design a series around one concept that returns at higher levels of complexity, abstraction and transfer.',
      'stage-design':
        'The baseline method for building one classroom: settle the plan, call the generation tools in order, then verify.',
      'stage-dsl':
        'The map for reading and editing a classroom document with read_stage, patch_stage and grep_stage.',
      'style-clone':
        'Import another deck as a layout library, then teach new material in its palette, type and page grammar.',
      'teach-aloud':
        'Teach students directly: live trial teaching, questions at any time, or a narrated playable classroom.',
      'teacher-style-clone':
        'Distil a teacher way of speaking from a recording or handout when the session carries one.',
      'teacher-style-distillation':
        'Read a lesson recording, public-class transcript or plan, and turn its questioning and pacing into a rewritable method.',
      'understanding-by-design':
        'Plan with UbD backward design: enduring understandings, essential questions, GRASPS evidence, WHERETO activities.',
      'university-lesson-plan':
        'Turn a textbook, handout or goal into an auditable university lesson plan: learners, objectives, flow, homework.',
      vocational:
        'Design the course as a real work task: operation flow, tool state, safety boundaries and GO/STOP checks.',
      'workshop-style':
        'A hands-on workshop: an exercise every couple of pages, short setup slides, and a small project at the end.',
      'zone-of-proximal-development':
        'A diagnostic-then-practice lesson: review, scaffolded practice, independent checks and an evidence-based next step.',
    },
  },
  preview: {
    eyebrow: 'Working on it',
    queuedEyebrow: 'Queued',
    queued: 'Waiting in the queue',
    queuedDesc: 'Other requests are ahead of this one; it starts on its own.',
    understanding: 'Understanding your request',
    understandingDesc: 'Reading what you asked for and what it needs…',
    asking: 'A quick question',
    askingDesc: 'The agent continues once you answer.',
    assembling: 'Assembling the classroom',
    assemblingDesc: 'Creating the course and casting its teacher and classmates…',
    opening: 'Opening the classroom',
    page: 'Page {{order}}',
    pageCaption: 'Page {{order}} · {{title}}',
    skills: 'Equipped skills',
    resting: 'Your course will appear here',
    restingDesc: 'Keep talking in the conversation; when a course is built, it opens in this tab.',
  },
  thinking: {
    active: 'Thinking…',
    done: 'Thought',
    doneWithDuration: 'Thought for {{duration}}',
  },
  system: {
    technicalDetails: 'Technical details',
    repeated: 'Same notice appeared {{count}} times in a row',
    resumed: 'Continued from the interruption',
    recovering: 'Generation was interrupted and is recovering automatically',
    steerQueued: 'The agent will respond after finishing the current step',
    runFailed: 'This build failed',
    retryHint: 'Send another message to retry',
    retryOrNewChatHint: 'Send another message to retry, or start a new chat if it keeps failing',
    retryAction: 'Retry',
    retryPrompt: 'Please retry the step that just failed.',
    /** The compaction divider: everything above it lives on as a summary. */
    contextCompacted: 'Earlier messages were summarized to continue this conversation',
    /**
     * Before → after, not "N summarized": `messagesAfter` counts the summary
     * plus the kept tail, so the difference is the only honest claim.
     */
    contextCompactedMeta:
      'Context: {{messagesBefore}} → {{messagesAfter}} messages · about {{tokensBefore}} → {{tokensAfter}} tokens',
    contextSummaryFailed:
      'This conversation reached the context limit and summarizing its earlier messages failed, so this turn was stopped',
    /**
     * Neutral about summarizing: this reason is also raised with compaction
     * turned off, and when no cut fits before any summary is made.
     */
    contextStillTooLarge: "This conversation is too long for the model's context limit",
    contextNoBoundary: "A single message or attachment is too large for the model's context limit",
    shortenOrNewChatHint: 'Shorten the message or attachments, or start a new chat',
    startNewChat: 'Start a new chat',
    contextBudgetInvalid:
      "The current model's context budget is misconfigured. This turn has been stopped.",
    stopped: 'This build was stopped',
    workerInterrupted:
      'Interrupted by a worker restart. This call produced no result; the agent will retry it if needed.',
    userStopped: 'Interrupted by stop. This call produced no result.',
  },
  tool: {
    errorSeparator: ': ',
    recoverySeparator: '; ',
    /** How a list of names (the roster's cast) is joined on one row. */
    listSeparator: ', ',
    group: {
      tools: '{{count}} tool calls',
      failed: '{{count}} failed',
      done: 'Completed',
    },
    section: {
      input: 'Input',
      error: 'Error',
      result: 'Raw result',
      images: 'Images',
      outline: 'Outline',
      process: 'Process',
      truncated: 'Result too long; truncated',
    },
    imageSearch: {
      candidates: 'candidates',
      attached: 'attached for vision',
      evidenceTitle: 'Images actually sent to the model',
      attachedHint: 'Green-dot images were attached to the next vision request.',
      singleQueryHint:
        'This was one search query. Treat it as a first sample and search complementary views before modelling.',
      resultsTitle: 'Search results and sources',
      untitled: 'Untitled image',
      openPreview: 'Open in the preview panel',
      openSource: 'Open source page',
    },
    pageType: {
      quiz: 'Quiz',
      practice: 'Practice',
      interactive: 'Interactive',
      slide: 'Slide',
    },
    label: {
      listMaterials: 'Check materials',
      listMaterialFolders: 'Check knowledge base folders',
      createMaterialFolder: 'Create knowledge base folder',
      renameMaterialFolder: 'Rename knowledge base folder',
      moveMaterials: 'Move materials',
      renameMaterial: 'Rename material',
      extractMaterial: 'Extract material',
      waitMaterials: 'Wait for material extraction',
      readMaterial: 'Read material',
      useMaterialMedia: 'Use material media',
      searchMaterial: 'Search materials',
      clipAudio: 'Clip reference audio',
      registerVoice: 'Register cloned voice',
      listVoices: 'List available voices',
      webSearch: 'Search the web',
      imageSearch: 'Search images',
      fetchUrl: 'Fetch webpage',
      runCommand: 'Run command',
      readCommandOutput: 'Read command output',
      stopCommand: 'Stop command',
      readFile: 'Read file',
      writeFile: 'Write file',
      listFiles: 'List project files',
      manageFile: 'Manage project file',
      runBuild: 'Run build',
      collectBuild: 'Collect build result',
      readTeachingSkill: 'Read teaching section',
      requestReview: 'Ask for review',
      respondToLearner: 'Answer your question',
      cueUser: 'Suggest replies',
      openBoard: 'Open the whiteboard',
      closeBoard: 'Put the whiteboard away',
      pointAtCode: 'Point at code',
      pointAtPreview: 'Point at the app',
      completeTeachingStage: 'Complete teaching step',
      loadSkill: 'Load skill',
      createSkillSaved: 'Skill saved',
      createSkillFailed: 'Could not save skill',
      readSkill: 'Read skill source',
      patchSkill: 'Edit skill',
      searchClassrooms: 'Search classrooms',
      readClassroom: 'Read classroom',
      searchChats: 'Search chats',
      readChat: 'Read chat',
      generateOutline: 'Plan classroom',
      generateScene: 'Generate page',
      generateSceneOrder: 'Generate page {{order}}',
      duplicateScene: 'Duplicate page',
      generateActions: 'Generate narration',
      generateActionsOrder: 'Generate narration for page {{order}}',
      generateTts: 'Synthesize speech',
      generateTtsOrder: 'Synthesize speech for page {{order}}',
      generateImage: 'Generate illustration',
      generateVideo: 'Generate video',
      previewScene: 'Preview page',
      readCourse: 'Read classroom',
      patchCourse: 'Edit classroom',
      grepCourse: 'Search classroom',
      editDeck: 'Reorder pages',
      editPage: 'Edit page',
      listScenes: 'Check current classroom',
      generateRoster: 'Design classroom roles',
      setRoster: 'Set classroom roles',
      importPptx: 'Import PPT',
      askUser: 'Ask you to confirm',
      createFolder: 'Create folder',
      moveToFolder: 'Move to folder',
      listFolderCourses: 'View classroom library',
      createStage: 'Create classroom',
      renameStage: 'Rename classroom',
      readStageOutline: 'Read classroom outline',
    },
    chip: {
      seconds: '{{count}} sec',
      results: '{{count}} results',
      attachedImages: '{{count}} attached',
      grepHits: '{{count}} hits',
      untrustedSource: 'Source is outside this session',
      availableInNewSession: 'Available in a new session',
      records: '{{count}} records',
      moreResults: 'More results available',
      pages: '{{count}} pages',
      constraintViolations: '{{count}} constraint violations',
      reusedOutline: 'Reused existing outline',
      reviseAsDirected: 'Revised as directed',
      pageOrder: 'Page {{order}}',
      duplicateExists: 'Copy already exists',
      actions: '{{count}} actions',
      voicedLines: '{{count}} lines voiced',
      unvoicedLines: '{{count}} lines without audio',
      synthesizedLines: '{{count}} lines synthesized',
      existingLines: '{{count}} lines already had audio',
      failedLines: '{{count}} lines failed',
      persistedPages: '{{count}} pages saved',
      missingPages: '{{count}} pages missing',
      roles: '{{count}} roles',
      noVoices: 'No voices available',
      notesPages: '{{count}} pages with speaker notes',
      sourceTruncated: 'Source had {{count}} pages; truncated',
      truncated: 'Truncated',
      options: '{{count}} options',
      courses: '{{count}} classrooms',
      allCourses: 'All classrooms',
      folderCourses: 'Classrooms in a folder',
      reusedCourse: 'Reused existing classroom',
      movedToFolder: 'Moved to folder',
      materialFolders: '{{count}} folders',
      material: '{{count}} material',
      materials: '{{count}} materials',
      extractionStarted: 'Started',
      extractionInProgress: 'Already in progress',
      extractionDone: 'Already extracted',
      extractionComplete: 'Finished',
      extractionStillRunning: 'Still extracting',
      parseFailed: 'Parse failed',
      folderExisted: 'Folder already existed',
      unchanged: 'No change',
      movedOutOfFolder: 'Moved out of folder',
    },
    error: {
      interrupted: 'Tool call interrupted',
      materialExtraction: 'Material extraction failed',
      listMaterials: 'Could not check materials',
      listMaterialFolders: 'Could not check knowledge base folders',
      createMaterialFolder: 'Could not create the knowledge base folder',
      renameMaterialFolder: 'Could not rename the knowledge base folder',
      moveMaterials: 'Could not move the materials',
      renameMaterial: 'Could not rename the material',
      readMaterial: 'Could not read material',
      searchMaterial: 'Could not search materials',
      clipAudio: 'Could not clip reference audio',
      registerVoice: 'Could not register cloned voice',
      listVoices: 'Could not list available voices',
      webSearch: 'Search failed',
      imageSearch: 'Image search failed',
      fetchUrl: 'Could not fetch webpage',
      runCommand: 'Command failed',
      readCommandOutput: 'Could not read command output',
      stopCommand: 'Could not stop command',
      readFile: 'Could not read file',
      loadSkill: 'Could not load skill',
      createSkill: 'Skill was not saved',
      readSkill: 'Could not read the skill',
      patchSkill: 'Skill was not changed',
      historyRead: 'Could not read history',
      generateOutline: 'Could not plan the classroom',
      generateScene: 'Could not generate page {{order}}',
      duplicateScene: 'Could not duplicate page',
      generateActions: 'Could not generate narration',
      noTtsProvider: 'Speech synthesis is not configured, so this page still has no audio',
      generateTts: 'Could not synthesize speech',
      generateImage: 'Could not generate illustration',
      generateVideo: 'Could not generate video',
      previewScene: 'Could not generate page preview',
      readCourse: 'Could not read the classroom',
      patchCourse: 'Could not edit the classroom',
      grepCourse: 'Could not search the classroom',
      editPage: 'Could not apply the edit',
      listScenes: 'Could not read the classroom',
      roster: 'Could not set the classroom roles',
      importPptx: 'Could not import the PPT',
      askUser: 'Could not send this question',
      createFolder: 'Could not create the folder',
      moveToFolder: 'Could not move the classroom into the folder',
      listFolderCourses: 'Could not read the classroom library',
      createStage: 'Could not create the classroom',
      renameStage: 'Could not rename the classroom',
      readStageOutline: 'Could not read the classroom outline',
      generic: 'Tool call failed',
    },
    progress: {
      scene: {
        prep: 'Lock page',
        content: 'Write content',
        actions: 'Add actions',
        save: 'Save',
        aligning: 'Aligning this page',
        arrangingReturnedActions: 'Actions are ready; arranging them',
        arrangingActions: 'Arranging classroom actions',
        layingOutReturnedContent: 'Layout is ready; placing it on the page',
        draftingContent: 'Drafting page content',
        failed: 'Could not generate this page',
        done: 'Page saved',
      },
      outline: {
        read: 'Read brief',
        plan: 'Plan structure',
        write: 'Write outline',
        reading: 'Reading your brief',
        ordering: 'Organizing page order',
        planning: 'Planning classroom structure',
        failed: 'Could not plan the outline',
        done: 'Outline ready',
      },
    },
  },
} as const;

type LocaleShape<T> = {
  readonly [K in keyof T]: T[K] extends string ? string : LocaleShape<T[K]>;
};

export const workbenchZh = {
  permission: {
    title: '需要授权',
    description: 'Agent 想调用可能影响本地工作区的工具。',
    allow: '允许一次',
    deny: '拒绝',
    risk: '风险',
    denied: '已拒绝这次请求。',
    stale: '这条授权请求已经失效。',
  },
  tasks: {
    progress: '工作进度',
    background: '后台任务',
    pending: '待开始',
    in_progress: '进行中',
    running: '运行中',
    completed: '已完成',
    failed: '失败',
    cancelled: '已取消',
    exhausted: '已达预算上限',
    orphaned: '已中断，待核对',
    files: '改动文件',
    checks: '检查记录',
    inspect: '请助手核对',
    stop: '请助手停止',
    inspectRequest: '请核对后台任务 {{id}} 的状态和实际成果，说明已完成和剩余的工作，先不要重新执行。',
    stopRequest: '请只停止后台任务 {{id}} 并确认它的最终状态，其他任务继续。',
    delegate: '分派任务',
    update: '更新任务',
    code: '运行脚本',
  },
  common: { loading: '加载中', send: '发送', backToWorkspace: '返回工作台' },
  launch: {
    createFailed: '创建任务失败，请重试',
    unknownSkill: '这个 Skill 已不存在，正在移除它并重试',
  },
  chat: {
    copyReply: '复制回复',
    copied: '已复制',
    stopFailed: '停止失败，请重试',
    sendFailed: '发送失败，请重试',
    elementRefsNotAccepted: '服务暂时不可用，请稍后重试。',
    jumpToBottom: '回到底部',
    interruptPlaceholder: '可以插话，回车发送',
    continuePlaceholder: '继续说点什么，回车发送',
    contextBlockedPlaceholder: '此会话已达长度上限，开始新聊天以继续',
    refsNeedInstruction: '输入对已选元素的指令后发送',
    stopping: '正在停止…',
    stoppingAria: '正在停止',
    stop: '停止本轮构建',
    queued: '正在排队，轮到后会自动开始',
    queuedPlaceholder: '排队中，可以先补充要求，回车发送',
    cancelQueued: '取消排队',
    waiting: '正在处理',
    emptyTitle: '开始一个新对话',
    emptyHint: '描述你想做的改动，或用 @ 指一门课堂',
  },
  question: {
    waiting: '等你回答',
    answered: '已回答',
    revive: '回到回答表单',
    multiHint: '可多选，选好后点「确认」',
    other: '其他…',
    keyHint: '↑↓ 选择 · Enter 确认',
    placeholder: '写下你的回答',
    confirm: '确认',
    submit: '提交',
    dismiss: '收起',
    recommended: '推荐',
    autoConfirm: '自动确认',
    autoConfirmed: '已自动选择推荐项，随时可以修改',
    showDetails: '展开',
    hideDetails: '收起',
    orAnswerInChat: '也可以直接在对话里回答',
    inFormBelow: '在下方表单里回答',
    inPreview: '在右侧预览中回答',
    multiAnswerSeparator: '、',
  },
  material: {
    remove: '移除 {{name}}',
    removeFailed: '移除上传失败材料',
    uploadFailed: '{{name}} 上传失败，请重试',
    fileTooLarge: '文件过大，请压缩或拆分后重试。',
    fileTooLargeWithLimit: '文件过大，请选择不超过 {{limit}}MB 的文件。',
    unsupportedType: '不支持此文件类型，请选择受支持的文件。',
    quotaExceeded: '已达到材料上传限额。',
    storageFull: '存储空间已达上限，无法上传这份资料。',
    uploadFailedShort: '上传失败',
    uploadInterrupted: '上传中断',
    parseFailedSendable: '{{reason}} · 仍可发送',
    briefTooLargeWithLimit: '超过 {{limit}}MB 上限',
    briefTooLarge: '文件过大',
    briefUnsupportedType: '不支持此文件类型',
    briefQuotaExceeded: '已达上传限额',
    briefStorageFull: '存储空间已满',
    parseFailedBrief: '解析失败 · 仍可发送',
    retryFailed: '无法重新解析，请稍后再试。',
    kind: {
      pdf: 'PDF',
      document: '文档',
      slides: '演示文稿',
      sheet: '表格',
      image: '图片',
      audio: '音频',
      video: '视频',
      text: '文本',
      other: '文件',
    },
    attachmentsLabel: '待发送的附件',
    parsing: '解析中',
    transcribing: '转写中',
    preview: '预览 {{name}}',
    previewUploading: '上传中 {{percent}}%，可以先看',
    previewFailed: '没有上传成功：{{reason}}',
    retryUpload: '重试 {{name}}',
    retryParse: '重新解析',
    retryParseNamed: '重新解析 {{name}}',
    capRefused:
      '这次的 {{count}} 个文件都没有添加：每条消息最多 {{max}} 个附件，现在还能加 {{room}} 个',
    dismissNotice: '知道了',
    blockedUploading: '{{count}} 个文件上传中，完成后可以发送',
    blockedFailed: '{{count}} 个文件没有上传成功，处理后才能发送',
    scrollForMore: '共 {{count}} 个附件，在上方滚动查看',
    dropHint: '松开即可添加附件',
    dropSlotOne: '1 个文件',
    dropSlot: '{{count}} 个文件',
    imagePosition: '第 {{index}} 张，共 {{total}} 张',
    listSeparator: '，',
    previousImage: '上一张',
    nextImage: '下一张',
    zoomIn: '放大',
    zoomOut: '缩小',
    zoomReset: '还原',
    closePreview: '关闭预览',
  },
  skill: {
    listFailed: 'Skill 列表加载失败',
    contentLoadFailed: 'Skill 正文加载失败',
    settings: {
      menuLabel: 'skill 设置',
      title: 'skill 设置',
      description: '管理你的 skill：上传 zip 安装新的，下载已有的，或删除不再需要的。',
      upload: '上传 skill',
      uploadZip: '上传 zip 包',
      uploadFolder: '上传文件夹',
      errNotZip: '只能上传 zip 包',
      errNoSkillMdZip: '压缩包里找不到 SKILL.md',
      errNoSkillMdFolder: '文件夹里找不到 SKILL.md',
      errNoName: 'SKILL.md 的 frontmatter 缺少 name',
      errDuplicate: '已有名为 {{name}} 的 skill，请改名后重试',
      errTimeout: '上传超时，请重试',
      errRejected: '服务端拒绝了这次上传',
      retry: '重试',
      mySkills: '我的 skill',
      builtinSkills: '内置 skill',
      emptyMySkills: '还没有自己的 skill——上传一个 zip，或在对话里让 agent 从历史创建。',
      newUpload: '新上传',
      refsNote: '· 含 {{count}} 个参考文档',
      downloadLabel: '下载',
      removeLabel: '删除',
      removeConfirm: '确定删除这个 skill？对话中它将不再可用。',
      cancel: '取消',
      confirmDelete: '删除',
    },
    title: {
      'build-personal-skill': '创建专属 Skill',
      'curriculum-planner': '系列课规划',
      'zone-of-proximal-development': '习题课（最近发展区）',
      'stage-dsl': '课堂文档结构',
      'deep-interactive': '深度交互',
      'data-analysis': '数据分析',
      'deep-research': '深度调研',
      'fact-check': '事实核查',
      'feynman-learning': '费曼学习法',
      'k12-core-literacy-planning': '核心素养教学设计',
      'learning-to-learn': '学会学习（Learning to Learn）',
      'long-form-sitting': '长课规划',
      'lecture-style': '大师讲授',
      'page-clone': '页面克隆',
      'pptx-import': 'PPT 导入',
      'ppt-workflow': '课件制作',
      'slide-copy-editor': '课件文字润色',
      'teaching-deck-architect': '课件结构设计',
      'predict-observe-explain': '探究课（预测—观察—解释）',
      'pro-editing': '专业编辑',
      'presentation-design': '演示文稿视觉设计',
      'slide-typography': '文字与版式设计',
      'slide-art-direction': '配图与视觉指导',
      'slide-evidence': '证据与数据表达',
      'slide-diagram': '机制与关系图解',
      'slide-sequence': '课堂节奏与分步揭示',
      'slide-craft': '页面设计',
      'slide-dsl': '页面数据结构',
      'social-emotional-learning': '社会情感学习（SEL）',
      'spiral-curriculum': '螺旋式课程设计',
      'stage-design': '课堂设计',
      'style-clone': '名师复刻',
      'teacher-style-clone': '名师风格',
      'understanding-by-design': '理解本位设计（UbD）',
      vocational: '职业实训',
      'workshop-style': '互动工作坊',
      'curriculum-alignment': '课标对齐与检索',
      'exam-authoring': '命题与组卷',
      'homework-grading': '作业批改与评语',
      'interactive-lab': '三维实验与可拆解模型',
      'interactive-inquiry': '互动探究与情境推演',
      'office-writing': '办公写作',
      'learning-diagnosis': '解题与错因诊断',
      'lesson-coach': '共同备课',
      'personalized-study': '因材施教',
      'science-explainer-video': '科普短片与实验影像',
      'science-formula-lab': '理科公式与实验',
      'teach-aloud': '互动试讲',
      'teacher-style-distillation': '评课与授课分析',
      'university-lesson-plan': '高校教案设计',
    },
    /**
     * 每个内置技能用一两句话说清它对老师的作用。
     * 这里不用 SKILL.md 的 description：那是模型挑选技能用的字段说明，
     * 满是字段名与路径，读起来像机器笔记，不适合出现在技能页上。
     */
    description: {
      'build-personal-skill': '从你过去的课堂与对话里提炼做课方法，生成可复用的专属 Skill。',
      'curriculum-alignment':
        '把教学目标、题目或材料对齐到课程标准，给出带出处的对照表，不编造条目编号或原文。',
      'curriculum-planner':
        '把「7 天学 Python」这类需求拆成系列课堂：先确认整份课表，再逐节生成，归入同一个文件夹。',
      'deep-interactive':
        '让学习者在多数页面动手操作：模拟实验、可探索图表、可运行代码、3D 场景，讲授页只留开场与收束。',
      'data-analysis': '核对口径、缺失值和分母，复算指标，区分数据支持的结论与推测。',
      'deep-research': '查找资料、比对不同来源，给出可追溯的链接、关键结论与尚未核实的信息。',
      'exam-authoring': '先定双向细目表，再按题型规范出题，附答案、解析、评分标准与覆盖度自检。',
      'fact-check': '逐项核对事实与原始出处，指出证据冲突、未核实信息和需要修正的内容。',
      'feynman-learning':
        '把概念变成费曼循环：先让学生讲，暴露最小缺口，再用追问重建解释，最后迁移到新情境。',
      'homework-grading':
        '先定评分点，再逐份判对错、定位错因、按点给分，产出可直接使用的评语和班级汇总。',
      'interactive-inquiry': '制作动态图、虚拟实验、证据对读、时空地图和可回退的分支情境。',
      'office-writing': '按读者与用途起草、修改通知、会议纪要、邮件和报告。',
      'interactive-lab':
        '为物理、化学、生物等主题制作 Three.js 三维模型、虚拟实验与可拆解演示，并按验收标准自查。',
      'k12-core-literacy-planning':
        '按 2022 课标设计单节中小学课程，用真实情境和任务群组织学习，覆盖各学段各学科。',
      'learning-diagnosis':
        '解答原题并核验推理与答案，分析学生作答，给出可直接用于课堂的分步讲解、追问和变式。',
      'learning-to-learn':
        '在学科课堂里并行训练学习方法：提取练习、自我解释、先预测后反馈、监控自己的理解。',
      'lecture-style':
        '连续讲授型课程：页面信息密度高，旁白围绕多个真实案例层层推进，检查点少而精。',
      'lesson-coach': '主动选择或明确要求备课时启用，围绕学习难点设计活动、板书、追问和评价。',
      'long-form-sitting':
        '把 25–240 分钟的一次课拆成有教学功能的模块，按每分钟约 0.45 页估算页数并分配旁白。',
      'page-clone': '复制已有页面作为模板，再逐处改写文案，让新页继承原页的设计。',
      'personalized-study':
        '针对一位学生或同基础小组：分析作答与成绩，做诊断短测、定制学习计划和分层练习。',
      'ppt-workflow': '根据教学需求制作演示文稿，并检查生成的页面。',
      'slide-copy-editor': '精简每页的标题和正文，保留重要知识点，让学生更容易读懂。',
      'teaching-deck-architect': '围绕教学目标安排课件顺序，规划每页的讲解重点和课堂活动。',
      'pptx-import':
        '把上传的 .pptx 追加进已建课堂，保留原版排版，逐页检查后再补旁白、动作与语音。',
      'predict-observe-explain':
        '围绕预测—观察—解释设计探究课：先让学生表态并说明理由，再用观察到的证据修正解释。',
      'pro-editing':
        '修改已有课程：修页面、调版式、修测验、改旁白、重排页序，把整门课的质量提上来。',
      'science-explainer-video':
        '为初高中制作科普微视频：分镜、旁白与字幕；没有视频模型时，交付可直接拍摄的脚本。',
      'science-formula-lab':
        '公式书写、推导与验算，以及实验题和实验方案：量纲、单位、有效数字、控制变量与误差分析。',
      'presentation-design':
        '根据教学目标和素材选择视觉方向，按页组合排版、配图、数据、图解和课堂节奏。',
      'slide-typography':
        '根据阅读顺序、字形和留白组织页面，可自由探索杂志、海报、网格等视觉语言。',
      'slide-art-direction':
        '选择、查找或生成合适的图片，规划裁切和文字留白，区分示意图与真实证据。',
      'slide-evidence': '检查样本、分母和结论边界，按问题选择可编辑的图表或表格。',
      'slide-diagram': '画清步骤、因果、层次和空间关系，保留可读标签和可编辑结构。',
      'slide-sequence': '安排预测、观察、讨论与反馈的时机，兼顾现场演示和静态导出。',
      'slide-craft':
        '单页设计规范：画布几何、文字高度表、字号层级、对比配色与间距节奏，改版式时照它执行。',
      'slide-dsl':
        '幻灯片 DSL 的字段手册：画布、主题、各类元素字段，以及 read_stage / patch_stage 的修改规则。',
      'social-emotional-learning':
        '把情绪觉察、自我管理、共情、协作与负责任决策融进学科课堂，而不是另开一节心理课。',
      'spiral-curriculum':
        '围绕一条概念主线设计系列课，让同一概念在更高的复杂度、抽象度与迁移距离上反复回访。',
      'stage-design':
        '从零建一节课堂的基线流程：先在对话里谈定方案，再依次调用生成工具，最后逐项验收。',
      'stage-dsl':
        '用 read_stage / patch_stage / grep_stage 读写课堂文档的地图，再按需转到测验、互动、PBL 字段手册。',
      'style-clone':
        '导入他人的课件作为版式库，用它的配色、字体与分页方式讲授新内容，成品像原作者做的。',
      'teach-aloud':
        '面向学生直接讲课与模拟试讲：随时提问、更换讲法、加入点评，或生成带讲解的可播放课堂。',
      'teacher-style-clone': '会话里挂了教师的课堂录像或讲义时，提炼这位老师的讲法用于新课堂。',
      'teacher-style-distillation':
        '从课堂实录、公开课转写或教案中提炼可迁移的授课方式，评析提问、节奏、板书与学习证据。',
      'understanding-by-design':
        '用 UbD 逆向设计一节课或一个系列：先定持久理解与基本问题，再设计表现性证据和学习活动。',
      'university-lesson-plan':
        '把教材、讲义或教师目标整理成可审核的高校单次课教案：学情、目标、重难点、流程与作业。',
      vocational:
        '把课程设计成真实工作任务：操作流程、工具与设备状态、安全边界，以及可判定的通过/停止标准。',
      'workshop-style':
        '动手型工作坊：每两页一次练习或检查，短页面只负责布置任务，最后合成一个小作品。',
      'zone-of-proximal-development':
        '按最近发展区设计诊断—复习—支架练习—独立检测的连贯课，并给出基于证据的下一步。',
    },
  },
  preview: {
    eyebrow: '正在进行',
    queuedEyebrow: '排队中',
    queued: '正在排队',
    queuedDesc: '前面还有任务在进行，轮到后会自动开始。',
    understanding: '理解你的需求',
    understandingDesc: '正在阅读你的要求和相关资料…',
    asking: '需要你确认一下',
    askingDesc: '回答后继续。',
    assembling: '搭建课堂',
    assemblingDesc: '正在创建课程，安排老师和同学…',
    opening: '正在打开课堂',
    page: '第 {{order}} 页',
    pageCaption: '第 {{order}} 页 · {{title}}',
    skills: '已装备的技能',
    resting: '课程会出现在这里',
    restingDesc: '在对话里继续；生成课程后会在这个标签页打开。',
  },
  thinking: {
    active: '思考中…',
    done: '已思考',
    doneWithDuration: '已思考 {{duration}}',
  },
  system: {
    technicalDetails: '技术详情',
    repeated: '相同提示连续出现 {{count}} 次',
    resumed: '已从中断处继续生成',
    recovering: '生成暂时中断，正在自动恢复',
    steerQueued: 'agent 会在当前这一步做完后回应你',
    runFailed: '本轮生成失败',
    retryHint: '可以再说一句让它重试',
    retryOrNewChatHint: '可以再说一句让它重试；如果反复失败，请开始新聊天',
    retryAction: '重试',
    retryPrompt: '请重试刚才失败的步骤。',
    contextCompacted: '已将较早的消息压缩为摘要以继续对话',
    contextCompactedMeta:
      '上下文：{{messagesBefore}} → {{messagesAfter}} 条消息 · 约 {{tokensBefore}} → {{tokensAfter}} tokens',
    contextSummaryFailed: '此会话已超出上下文上限，且早期消息的摘要生成失败，本轮已停止',
    contextStillTooLarge: '此会话过长，超出了模型上下文上限',
    contextNoBoundary: '单条消息或附件过大，超出了模型上下文上限',
    shortenOrNewChatHint: '请精简消息或附件，或开始新聊天',
    startNewChat: '开始新聊天',
    contextBudgetInvalid: '当前模型的上下文预算配置异常，本轮已停止。',
    stopped: '本轮生成已停止',
    workerInterrupted: '被 worker 重启打断，这次调用没有产生结果；agent 会在新一次尝试里按需重发。',
    userStopped: '已被停止打断，这次调用没有产生结果。',
  },
  tool: {
    errorSeparator: '：',
    recoverySeparator: '；',
    listSeparator: '、',
    group: {
      tools: '{{count}} 个工具调用',
      failed: '{{count}} 个失败',
      done: '已完成',
    },
    section: {
      input: '入参',
      error: '错误',
      result: '结果原文',
      images: '图片',
      outline: '大纲',
      process: '过程',
      truncated: '结果过长，已截断',
    },
    imageSearch: {
      candidates: '个候选',
      attached: '张已发送给视觉模型',
      evidenceTitle: '实际发送给模型的参考图',
      attachedHint: '绿点表示这张图已附加到下一次视觉模型请求。',
      singleQueryHint:
        '这次只执行了一个搜索词。建模前还应补充整体、内部结构、局部标注或另一视角的搜索。',
      resultsTitle: '搜索候选与来源',
      untitled: '未命名图片',
      openPreview: '在右侧预览面板打开',
      openSource: '打开来源页面',
    },
    pageType: { quiz: '测验', practice: '实训', interactive: '互动', slide: '图文' },
    label: {
      listMaterials: '检查材料',
      listMaterialFolders: '查看知识库文件夹',
      createMaterialFolder: '新建知识库文件夹',
      renameMaterialFolder: '重命名知识库文件夹',
      moveMaterials: '移动材料',
      renameMaterial: '重命名材料',
      extractMaterial: '解析材料',
      waitMaterials: '等待材料解析',
      readMaterial: '读取材料',
      useMaterialMedia: '复用媒体素材',
      searchMaterial: '搜索材料',
      clipAudio: '截取参考音频',
      registerVoice: '注册克隆音色',
      listVoices: '查看可用音色',
      webSearch: '联网搜索',
      imageSearch: '图片搜索',
      fetchUrl: '抓取网页',
      runCommand: '执行命令',
      readCommandOutput: '读取命令输出',
      stopCommand: '停止命令',
      readFile: '读取文件',
      writeFile: '写入文件',
      listFiles: '查看项目文件',
      manageFile: '管理项目文件',
      runBuild: '运行构建',
      collectBuild: '收集构建结果',
      readTeachingSkill: '阅读教学步骤',
      requestReview: '提出审阅问题',
      respondToLearner: '回答你的问题',
      cueUser: '给出推荐回复',
      openBoard: '打开白板',
      closeBoard: '收起白板',
      pointAtCode: '指向代码',
      pointAtPreview: '指向作品',
      completeTeachingStage: '完成当前教学环节',
      loadSkill: '加载 skill',
      createSkillSaved: '已保存 Skill',
      createSkillFailed: '保存 Skill 失败',
      readSkill: '读取 Skill 原文',
      patchSkill: '编辑 Skill',
      searchClassrooms: '搜索课堂',
      readClassroom: '读取课堂',
      searchChats: '搜索对话',
      readChat: '读取对话',
      generateOutline: '规划课堂',
      generateScene: '生成页面',
      generateSceneOrder: '生成第 {{order}} 页',
      duplicateScene: '复制页面',
      generateActions: '生成旁白',
      generateActionsOrder: '生成第 {{order}} 页旁白',
      generateTts: '合成语音',
      generateTtsOrder: '合成第 {{order}} 页语音',
      generateImage: '生成插图',
      generateVideo: '生成视频',
      previewScene: '预览页面',
      readCourse: '读取课堂',
      patchCourse: '编辑课堂',
      grepCourse: '搜索课堂',
      editDeck: '调整页序',
      editPage: '编辑页面',
      listScenes: '检查当前课堂',
      generateRoster: '设计课堂角色',
      setRoster: '设定课堂角色',
      importPptx: '导入 PPT',
      askUser: '向你确认',
      createFolder: '新建文件夹',
      moveToFolder: '归入文件夹',
      listFolderCourses: '查看课堂目录',
      createStage: '新建课堂',
      renameStage: '重命名课堂',
      readStageOutline: '读取课堂大纲',
    },
    chip: {
      seconds: '{{count}} 秒',
      results: '{{count}} 条结果',
      attachedImages: '已发送 {{count}} 张',
      grepHits: '{{count}} 处命中',
      untrustedSource: '来源不在本会话内',
      availableInNewSession: '可在新会话调用',
      records: '{{count}} 条',
      moreResults: '还有下一页',
      pages: '{{count}} 页',
      constraintViolations: '{{count}} 处不满足约束',
      reusedOutline: '沿用已有大纲',
      reviseAsDirected: '按指示修订',
      pageOrder: '第 {{order}} 页',
      duplicateExists: '副本已存在',
      actions: '{{count}} 个动作',
      voicedLines: '{{count}} 句配了音',
      unvoicedLines: '{{count}} 句没配上音',
      synthesizedLines: '{{count}} 句已合成',
      existingLines: '{{count}} 句本来就有',
      failedLines: '{{count}} 句失败',
      persistedPages: '已落库 {{count}} 页',
      missingPages: '缺 {{count}} 页',
      roles: '{{count}} 位角色',
      noVoices: '没有可用音色',
      notesPages: '{{count}} 页带讲稿',
      sourceTruncated: '原文件 {{count}} 页，已截断',
      truncated: '已截断',
      options: '{{count}} 个选项',
      courses: '{{count}} 个课堂',
      allCourses: '全部课堂',
      folderCourses: '某个文件夹内',
      reusedCourse: '沿用已建课堂',
      movedToFolder: '已归入文件夹',
      materialFolders: '{{count}} 个文件夹',
      material: '{{count}} 份材料',
      materials: '{{count}} 份材料',
      extractionStarted: '已开始解析',
      extractionInProgress: '已在解析中',
      extractionDone: '此前已解析完成',
      extractionComplete: '解析完成',
      extractionStillRunning: '仍在解析',
      parseFailed: '解析失败',
      folderExisted: '文件夹已存在',
      unchanged: '没有变化',
      movedOutOfFolder: '已移出文件夹',
    },
    error: {
      interrupted: '工具调用已中断',
      materialExtraction: '材料解析失败',
      listMaterials: '检查材料失败',
      listMaterialFolders: '没能查看知识库文件夹',
      createMaterialFolder: '知识库文件夹没能建好',
      renameMaterialFolder: '知识库文件夹没能改名',
      moveMaterials: '材料没能移动',
      renameMaterial: '材料没能改名',
      readMaterial: '读取材料失败',
      searchMaterial: '搜索材料失败',
      clipAudio: '参考音频没能截取',
      registerVoice: '克隆音色没能注册',
      listVoices: '可用音色没能列出',
      webSearch: '搜索失败',
      imageSearch: '图片搜索失败',
      fetchUrl: '网页没能抓取',
      runCommand: '命令执行失败',
      readCommandOutput: '命令输出没能读取',
      stopCommand: '命令没能停止',
      readFile: '读取失败',
      loadSkill: '加载失败',
      createSkill: 'Skill 未保存',
      readSkill: 'Skill 读取失败',
      patchSkill: 'Skill 未修改',
      historyRead: '历史记录读取失败',
      generateOutline: '课堂没能规划出来',
      generateScene: '第 {{order}} 页没有写成',
      duplicateScene: '页面没能复制',
      generateActions: '旁白没能生成',
      noTtsProvider: '这台部署没有配置语音合成，这一页仍然没有声音',
      generateTts: '语音没能合成',
      generateImage: '插图没能生成',
      generateVideo: '视频没能生成',
      previewScene: '页面截图没能生成',
      readCourse: '读取课堂失败',
      patchCourse: '课堂没能改好',
      grepCourse: '搜索课堂失败',
      editPage: '没有改成',
      listScenes: '读取课堂失败',
      roster: '课堂角色没能定下来',
      importPptx: 'PPT 没能导入',
      askUser: '这个问题没能发出',
      createFolder: '文件夹没能建好',
      moveToFolder: '课堂没能归入文件夹',
      listFolderCourses: '课堂目录没能读出来',
      createStage: '课堂没能建好',
      renameStage: '课堂没能改名',
      readStageOutline: '课堂大纲没能读出来',
      generic: '调用失败',
    },
    progress: {
      scene: {
        prep: '锁定页面',
        content: '写内容',
        actions: '配动作',
        save: '落库',
        aligning: '正在对齐这一页',
        arrangingReturnedActions: '动作稿已返回，正在编排',
        arrangingActions: '正在编排课堂动作',
        layingOutReturnedContent: '版式稿已返回，正在落版',
        draftingContent: '正在起草页面内容',
        failed: '这一页没有写成',
        done: '页面已落库',
      },
      outline: {
        read: '读需求',
        plan: '规划结构',
        write: '写出大纲',
        reading: '正在读你的需求',
        ordering: '正在整理页序',
        planning: '正在规划课堂结构',
        failed: '大纲没有规划出来',
        done: '大纲已就绪',
      },
    },
  },
} as const satisfies LocaleShape<typeof workbenchEn>;

export type WorkbenchCopyKey = `workbench.${string}`;

export type WorkbenchTranslator = (
  key: WorkbenchCopyKey,
  options?: Record<string, unknown>,
) => string;

function readPath(value: unknown, path: readonly string[]): unknown {
  let current = value;
  for (const part of path) {
    if (!current || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

type WorkbenchResource = Record<string, unknown>;

/**
 * The other ten locales.
 *
 * `workbenchEn` is the shape and `workbenchZh` is its Chinese twin; every other
 * locale is a JSON overlay on one of those two, so a key that a locale has not
 * translated yet resolves to English (or, for `zh-TW`, to Simplified) instead of
 * to the key. Same precedence as i18next applies to `live-locales/*.json`, which
 * is what keeps the hook-free translator below and the React `t` in agreement.
 */
const localeOverrides: Record<string, WorkbenchResource> = {
  'zh-TW': workbenchZhTW,
  'ja-JP': workbenchJaJP,
  'ko-KR': workbenchKoKR,
  'de-DE': workbenchDeDE,
  'fr-FR': workbenchFrFR,
  'es-MX': workbenchEsMX,
  'pt-BR': workbenchPtBR,
  'ru-RU': workbenchRuRU,
  'ar-SA': workbenchArSA,
  'vi-VN': workbenchViVN,
};

function isRecord(value: unknown): value is WorkbenchResource {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function mergeResource(base: WorkbenchResource, overlay: WorkbenchResource): WorkbenchResource {
  const result: WorkbenchResource = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    result[key] =
      isRecord(value) && isRecord(result[key])
        ? mergeResource(result[key] as WorkbenchResource, value)
        : value;
  }
  return result;
}

const resourceCache = new Map<string, WorkbenchResource>();

/**
 * The whole workbench copy map for one locale — the resource i18next registers
 * under `workbench.*` and the table the hook-free translator reads.
 */
export function workbenchResourceFor(locale: string): WorkbenchResource {
  const cached = resourceCache.get(locale);
  if (cached) return cached;
  const base: WorkbenchResource = locale.toLowerCase().startsWith('zh') ? workbenchZh : workbenchEn;
  const overlay = localeOverrides[locale];
  const resource = overlay ? mergeResource(base, overlay) : base;
  resourceCache.set(locale, resource);
  return resource;
}

/** Hook-free translator for pure presentation helpers and unit tests. */
export function createWorkbenchTranslator(locale: string): WorkbenchTranslator {
  const resource = workbenchResourceFor(locale);
  return (key, options) => {
    const path = key.replace(/^workbench\./, '').split('.');
    const value = readPath(resource, path);
    if (typeof value !== 'string') return key;
    return value.replace(/{{(\w+)}}/g, (_, name: string) => String(options?.[name] ?? ''));
  };
}

export const defaultWorkbenchTranslator = createWorkbenchTranslator('zh-CN');
