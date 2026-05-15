import i18n from 'i18next';
import { initReactI18next, useTranslation } from 'react-i18next';
import zhCN from './locales/zh-CN.json';

void i18n.use(initReactI18next).init({
  lng: 'zh-CN',
  fallbackLng: 'zh-CN',
  defaultNS: 'translation',
  ns: ['translation'],
  resources: {
    'zh-CN': { translation: zhCN },
  },
  interpolation: {
    escapeValue: false,
  },
});

export { useTranslation };
export default i18n;
