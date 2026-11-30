const THEME_STORAGE_KEY = 'lhamacorp-proxy-theme';
const THEME_LIGHT = 'light';
const THEME_DARK = 'dark';

const MOON_ICON = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
const SUN_ICON = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';

class ThemeManager {
  constructor() {
    this.currentTheme = this.getStoredTheme();
    this.init();
  }

  init() {
    this.applyTheme(this.currentTheme);
    this.updateToggleButton(this.currentTheme);
  }

  getStoredTheme() {
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === THEME_LIGHT || stored === THEME_DARK) return stored;
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? THEME_DARK : THEME_LIGHT;
    } catch (error) {
      return THEME_LIGHT;
    }
  }

  storeTheme(theme) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (error) {}
  }

  applyTheme(theme) {
    if (theme === THEME_DARK) {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    this.currentTheme = theme;
  }

  toggleTheme() {
    const previousTheme = this.currentTheme;
    const newTheme = previousTheme === THEME_LIGHT ? THEME_DARK : THEME_LIGHT;
    this.applyTheme(newTheme);
    this.storeTheme(newTheme);
    this.updateToggleButton(newTheme);

    document.dispatchEvent(new CustomEvent('themeChanged', {
      detail: { theme: newTheme, previousTheme }
    }));
  }

  updateToggleButton(theme) {
    const toggleBtn = document.getElementById('theme-toggle-btn');
    if (toggleBtn) {
      const label = theme === THEME_DARK ? 'Switch to light mode' : 'Switch to dark mode';
      toggleBtn.innerHTML = theme === THEME_DARK ? SUN_ICON : MOON_ICON;
      toggleBtn.title = label;
      toggleBtn.setAttribute('aria-label', label);
    }
  }

  setupToggleButton() {
    const toggleBtn = document.getElementById('theme-toggle-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => this.toggleTheme());
    }
  }

  getCurrentTheme() {
    return this.currentTheme;
  }

  setTheme(theme) {
    if (theme === THEME_LIGHT || theme === THEME_DARK) {
      this.applyTheme(theme);
      this.storeTheme(theme);
      this.updateToggleButton(theme);
    }
  }

  isDarkTheme() {
    return this.currentTheme === THEME_DARK;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ThemeManager, THEME_LIGHT, THEME_DARK };
}

window.themeManager = new ThemeManager();
