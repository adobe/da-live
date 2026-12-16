// Stands in for nx2's nx-search. Tests set its value and fire input themselves.
class MockNxSearch extends HTMLElement {}

if (!customElements.get('nx-search')) {
  customElements.define('nx-search', MockNxSearch);
}
