/**
 * @module ui-components
 *
 * Warstwa zgodności wstecznej: publiczny interfejs pozostaje bez zmian,
 * a implementacje są rozbite na wyspecjalizowane moduły w `ui/results`, `ui/preview`.
 */

export { createModalController } from './preview/modal-controller.js';
export { createPreviewController } from './preview/preview-controller.js';
export { highlightLabsInPreviewTableDom } from './preview/preview-labs-highlight.js';

export { createScheduleController } from './schedule-controller.js';

export { createResultsCategoryController } from './results/results-category-controller.js';
export { createResultsRenderer } from './results/results-renderer.js';
export { updateResultsCountInfoDom } from './results/results-dom.js';

export { createImportSummaryRenderer } from './import/import-summary-renderer.js';
