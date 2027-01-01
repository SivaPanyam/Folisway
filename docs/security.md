# Security and privacy

Document parsing and persistence belong on the user's device. Use local assets and avoid remote fetches in document display. File imports are untrusted. Validate their type and structure, reject unsupported or oversized structures gracefully, and render user-authored text as text.

For formats allowing markup and archives, enforce explicit allowed elements and resource references. Prevent traversal, oversized expansion, script execution and external document resources. Keep original files immutable and private source material outside diagnostic logs and service worker asset caches.

Verify routine workflows using browser network interception. Development dependency downloads are separate from application runtime traffic. Release requires dependency license and runtime behavior review, Content Security Policy checks, and least-privilege desktop capability review where applicable.

The PDF.js distribution includes an optional editor bridge that can call a supplied alt-text inference manager. Folisway strips that bridge from the pinned client module before bundling. The transformation fails if the expected upstream code changes, and the build rejects the removed inference entry points and known model file extensions. Folisway loads the local PDF worker and does not configure a viewer editor, telemetry client, or inference service.
