# Content-profile render routing contract

A task result must include explicit JSON marker blocks for the render worker. Missing or malformed markers are not silently defaulted; the Content Gate rejects the render.

Example marker blocks:

    AUTOPOLIS_CONTENT_RECIPE_JSON: {"profile":"cute-anime-cartoon-comedy","template":"chibi-v3","seed":"agent-83-20261202-a","palette":["coral","gold"],"captions":"Hero: I challenge you!"}
    AUTOPOLIS_CONTENT_COMPLIANCE_JSON: {"realPersonLikeness":false,"copyrightedIp":false,"musicRights":"original","realisticAi":false,"aiDisclosurePresent":false}
    AUTOPOLIS_CONTENT_METADATA_JSON: {"titleUnique":true,"descriptionUnique":true,"thumbnailUnique":true}
    AUTOPOLIS_CONTENT_VISUAL_REVIEW_JSON: {"hookVisualAt2s":true,"captionReadable":true,"captionSafeArea":true}

The recipe contains profile, template, unique seed, palette and caption plan. Compliance is an explicit declaration, not proof; owner review remains required. Visual-review booleans must come from actual rendered media review, not the script alone.

The worker requires explicit per-profile VIDEO_PROFILE_PROVIDER_MAP JSON, e.g.:

    {
      "anime-cinematic-scenic": "hf_zerogpu",
      "epic-creature-scale": "agnes_video",
      "typographic-explainer": "motion_graphics"
    }

This is schema example only; do not set routes to providers that are not configured/verified. No global provider fallback is allowed. Generic motion-graphics text cards are restricted to typographic-explainer. Unsupported profile/renderer combinations fail closed instead of reusing one template.

No-dialogue profiles (scenic, creature scale, game-feel, VFX) use an original synthetic music bed and do not invoke narration TTS. Other profiles use narration/caption pipeline. Tier 3 profiles without video-gen capability must be storyboard/animatic, clearly labeled; the worker must not claim finished anime/live-action.