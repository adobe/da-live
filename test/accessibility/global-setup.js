const ACCESSIBILITY_NOTICE = [
  '',
  '[accessibility notice] Automated checks target WCAG 2.2 Level AA, plus supplementary best-practice rules.',
  'A passing run is not a full WCAG conformance assessment or proof of compliance.',
  'Manual review is still required, including focus not being obscured, dragging alternatives,',
  'accessible authentication, zoom/reflow, and screen-reader behavior.',
  'Best-practice findings (for example, landmark placement) are supplementary; they do not',
  'automatically establish a WCAG violation. Their confirmed violations also fail this suite.',
  'Items marked "needs-review" require human review and do not by themselves fail a test.',
  'Violations listed in known-issues.js are reported as KNOWN and do not fail; all others do.',
  'Tooling fixture tests validate the harness, not the application\'s accessibility.',
  '',
].join('\n');

export default function globalSetup() {
  // Global setup runs once in the coordinator, not once per project or worker.
  // Unlike a reporter, this also survives CLI --reporter overrides.
  console.info(ACCESSIBILITY_NOTICE);
}
