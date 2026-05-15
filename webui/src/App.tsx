import { I18nextProvider } from 'react-i18next';
import { createHashRouter, RouterProvider } from 'react-router-dom';
import i18n from '@/i18n';
import { mainRoutes } from '@/router/MainRoutes';

const hashRouter = createHashRouter(mainRoutes);

function App() {
  return (
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={hashRouter} />
    </I18nextProvider>
  );
}

export default App;
