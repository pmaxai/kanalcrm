import { useAuth } from 'react-oidc-context';
import { Link, NavLink, Route, Routes } from 'react-router';
import { isUnauthorized } from './api/errors';
import { useMe } from './api/queries';
import { RequireRole } from './auth/RequireRole';
import { SmallBusinessWarning } from './components/SmallBusinessLimits';
import { displayName } from './format';
import { NotFoundPage } from './pages/NotFoundPage';
import { DispatchPage } from './pages/dispatch/DispatchPage';
import { InvoiceListPage, InvoicePage, ReviewQueuePage } from './pages/invoices/InvoicePages';
import { MailTemplatesPage } from './pages/MailTemplatesPage';
import { DunningPage, DunningSettingsPage } from './pages/dunning/DunningPages';
import { AccountingExportPage, ExportSettingsPage } from './pages/export/ExportPages';
import { CollectiveInvoicePage } from './pages/collective/CollectiveInvoicePage';
import { EditInsurerPage, InsurerListPage, NewInsurerPage } from './pages/insurers/InsurerPages';
import { RadioBar } from './components/RadioBar';
import { LegalTextsPage } from './pages/LegalTextsPage';
import { VideoShareSettingsPage } from './pages/VideoShareSettingsPage';
import { ReportCatalogPage } from './pages/ReportCatalogPage';
import { ReviewRulesPage } from './pages/ReviewRulesPage';
import { EditJobPage, JobListPage, JobPage, NewJobPage } from './pages/jobs/JobPages';
import {
  EditLegalEntityPage,
  LegalEntityListPage,
  LegalEntityPage,
  NewLegalEntityPage,
} from './pages/legal-entities/LegalEntityPages';
import { EditCustomerPage, NewCustomerPage } from './pages/customers/CustomerEditPages';
import { CustomerListPage } from './pages/customers/CustomerListPage';
import { CustomerPage } from './pages/customers/CustomerPage';
import {
  EditPropertyPage,
  NewPropertyPage,
  PropertyListPage,
  PropertyPage,
} from './pages/properties/PropertyPages';
import {
  EditPriceListPage,
  NewPriceListPage,
  PriceListListPage,
  PriceListPage,
} from './pages/price-lists/PriceListPages';
import { StartPage } from './pages/StartPage';
import { TeamsPage } from './pages/TeamsPage';
import { UsersPage } from './pages/UsersPage';
import { hasRole, type Role } from './roles';

/** Wer Kunden und Objekte sehen darf; bearbeiten dürfen nur Dispatcher (Vertrag: x-roles). */
const CUSTOMER_READERS: Role[] = ['dispatcher', 'accounting', 'management'];

/** Rahmen der Weboberfläche für angemeldete Benutzer. Bereiche erscheinen nur mit passender Rolle. */
export function App() {
  const auth = useAuth();
  const me = useMe();
  const roles = me.data?.roles ?? [];

  return (
    <div className="app">
      <header className="app-header">
        <Link className="brand" to="/">
          KanalMax CRM
        </Link>
        {me.data && (
          <nav className="app-nav" aria-label="Bereiche">
            {hasRole(roles, ...CUSTOMER_READERS) && <NavLink to="/auftraege">Aufträge</NavLink>}
            {hasRole(roles, ...CUSTOMER_READERS) && (
              <NavLink to="/disposition">Disposition</NavLink>
            )}
            {hasRole(roles, ...CUSTOMER_READERS) && <NavLink to="/rechnungen">Rechnungen</NavLink>}
            {hasRole(roles, 'dispatcher', 'accounting') && (
              <NavLink to="/pruefkorb">Prüfkorb</NavLink>
            )}
            {hasRole(roles, 'accounting', 'management') && (
              <NavLink to="/mahnungen">Mahnungen</NavLink>
            )}
            {hasRole(roles, 'accounting', 'management') && (
              <NavLink to="/sammelrechnungen">Sammelrechnungen</NavLink>
            )}
            {hasRole(roles, 'accounting', 'management') && <NavLink to="/export">Export</NavLink>}
            {hasRole(roles, ...CUSTOMER_READERS) && <NavLink to="/kunden">Kunden</NavLink>}
            {hasRole(roles, ...CUSTOMER_READERS) && <NavLink to="/objekte">Objekte</NavLink>}
            {hasRole(roles, ...CUSTOMER_READERS) && (
              <NavLink to="/versicherer">Versicherer</NavLink>
            )}
            {hasRole(roles, 'admin') && <NavLink to="/admin/rechtstraeger">Rechtsträger</NavLink>}
            {hasRole(roles, 'admin') && <NavLink to="/admin/preislisten">Preislisten</NavLink>}
            {hasRole(roles, 'admin') && <NavLink to="/admin/pruefregeln">Prüfregeln</NavLink>}
            {hasRole(roles, 'admin') && (
              <NavLink to="/admin/berichtsvorlagen">Berichtsvorlagen</NavLink>
            )}
            {hasRole(roles, 'admin') && <NavLink to="/admin/rechtstexte">Rechtstexte</NavLink>}
            {hasRole(roles, 'admin') && <NavLink to="/admin/freigabelinks">Freigabelinks</NavLink>}
            {hasRole(roles, 'admin') && <NavLink to="/admin/mailvorlagen">E-Mail-Vorlagen</NavLink>}
            {hasRole(roles, 'admin') && <NavLink to="/admin/mahnwesen">Mahnwesen</NavLink>}
            {hasRole(roles, 'admin') && <NavLink to="/admin/export">Export-Konten</NavLink>}
            {hasRole(roles, 'admin') && <NavLink to="/admin/teams">Teams</NavLink>}
            {hasRole(roles, 'admin') && <NavLink to="/admin/benutzer">Benutzer</NavLink>}
          </nav>
        )}
        <div className="account">
          {me.data && (
            <span>
              Angemeldet als <strong>{displayName(me.data)}</strong>
              {me.data.name?.trim() && <span className="username"> ({me.data.username})</span>}
            </span>
          )}
          <button type="button" onClick={() => void auth.signoutRedirect()}>
            Abmelden
          </button>
        </div>
      </header>
      {me.data && hasRole(roles, 'dispatcher') && <RadioBar />}
      <main className="app-main">
        {me.isError && !isUnauthorized(me.error) && (
          <div className="notice" role="alert">
            <p>
              <strong>Das CRM ist gerade nicht erreichbar.</strong> Bitte in ein paar Minuten erneut
              versuchen.
            </p>
            <button type="button" onClick={() => void me.refetch()}>
              Erneut versuchen
            </button>
          </div>
        )}
        {me.data && <SmallBusinessWarning roles={roles} />}
        {me.data && (
          <Routes>
            <Route path="/" element={<StartPage roles={roles} />} />
            <Route
              path="/pruefkorb"
              element={
                <RequireRole roles={roles} allowed={['dispatcher', 'accounting']}>
                  <ReviewQueuePage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/pruefregeln"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <ReviewRulesPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/freigabelinks"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <VideoShareSettingsPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/rechtstexte"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <LegalTextsPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/berichtsvorlagen"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <ReportCatalogPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/mahnwesen"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <DunningSettingsPage />
                </RequireRole>
              }
            />
            <Route
              path="/versicherer"
              element={
                <RequireRole roles={roles} allowed={CUSTOMER_READERS}>
                  <InsurerListPage />
                </RequireRole>
              }
            />
            <Route
              path="/versicherer/neu"
              element={
                <RequireRole roles={roles} allowed={['dispatcher', 'accounting']}>
                  <NewInsurerPage />
                </RequireRole>
              }
            />
            <Route
              path="/versicherer/:insurerId/bearbeiten"
              element={
                <RequireRole roles={roles} allowed={['dispatcher', 'accounting']}>
                  <EditInsurerPage />
                </RequireRole>
              }
            />
            <Route
              path="/sammelrechnungen"
              element={
                <RequireRole roles={roles} allowed={['accounting', 'management']}>
                  <CollectiveInvoicePage />
                </RequireRole>
              }
            />
            <Route
              path="/export"
              element={
                <RequireRole roles={roles} allowed={['accounting', 'management']}>
                  <AccountingExportPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/export"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <ExportSettingsPage />
                </RequireRole>
              }
            />
            <Route
              path="/mahnungen"
              element={
                <RequireRole roles={roles} allowed={['accounting', 'management']}>
                  <DunningPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/mailvorlagen"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <MailTemplatesPage />
                </RequireRole>
              }
            />
            <Route
              path="/rechnungen"
              element={
                <RequireRole roles={roles} allowed={CUSTOMER_READERS}>
                  <InvoiceListPage />
                </RequireRole>
              }
            />
            <Route
              path="/rechnungen/:invoiceId"
              element={
                <RequireRole roles={roles} allowed={CUSTOMER_READERS}>
                  <InvoicePage />
                </RequireRole>
              }
            />
            <Route
              path="/disposition"
              element={
                <RequireRole roles={roles} allowed={CUSTOMER_READERS}>
                  <DispatchPage roles={roles} />
                </RequireRole>
              }
            />
            <Route
              path="/auftraege"
              element={
                <RequireRole roles={roles} allowed={CUSTOMER_READERS}>
                  <JobListPage roles={roles} />
                </RequireRole>
              }
            />
            <Route
              path="/auftraege/neu"
              element={
                <RequireRole roles={roles} allowed={['dispatcher']}>
                  <NewJobPage />
                </RequireRole>
              }
            />
            <Route
              path="/auftraege/:jobId"
              element={
                <RequireRole roles={roles} allowed={CUSTOMER_READERS}>
                  <JobPage roles={roles} />
                </RequireRole>
              }
            />
            <Route
              path="/auftraege/:jobId/bearbeiten"
              element={
                <RequireRole roles={roles} allowed={['dispatcher']}>
                  <EditJobPage />
                </RequireRole>
              }
            />
            <Route
              path="/kunden"
              element={
                <RequireRole roles={roles} allowed={CUSTOMER_READERS}>
                  <CustomerListPage roles={roles} />
                </RequireRole>
              }
            />
            <Route
              path="/kunden/neu"
              element={
                <RequireRole roles={roles} allowed={['dispatcher']}>
                  <NewCustomerPage />
                </RequireRole>
              }
            />
            <Route
              path="/kunden/:customerId"
              element={
                <RequireRole roles={roles} allowed={CUSTOMER_READERS}>
                  <CustomerPage roles={roles} />
                </RequireRole>
              }
            />
            <Route
              path="/kunden/:customerId/bearbeiten"
              element={
                <RequireRole roles={roles} allowed={['dispatcher']}>
                  <EditCustomerPage />
                </RequireRole>
              }
            />
            <Route
              path="/objekte"
              element={
                <RequireRole roles={roles} allowed={CUSTOMER_READERS}>
                  <PropertyListPage roles={roles} />
                </RequireRole>
              }
            />
            <Route
              path="/objekte/neu"
              element={
                <RequireRole roles={roles} allowed={['dispatcher']}>
                  <NewPropertyPage />
                </RequireRole>
              }
            />
            <Route
              path="/objekte/:propertyId"
              element={
                <RequireRole roles={roles} allowed={CUSTOMER_READERS}>
                  <PropertyPage roles={roles} />
                </RequireRole>
              }
            />
            <Route
              path="/objekte/:propertyId/bearbeiten"
              element={
                <RequireRole roles={roles} allowed={['dispatcher']}>
                  <EditPropertyPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/rechtstraeger"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <LegalEntityListPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/rechtstraeger/neu"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <NewLegalEntityPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/rechtstraeger/:legalEntityId"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <LegalEntityPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/rechtstraeger/:legalEntityId/bearbeiten"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <EditLegalEntityPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/preislisten"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <PriceListListPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/preislisten/neu"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <NewPriceListPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/preislisten/:priceListId"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <PriceListPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/preislisten/:priceListId/bearbeiten"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <EditPriceListPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/teams"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <TeamsPage />
                </RequireRole>
              }
            />
            <Route
              path="/admin/benutzer"
              element={
                <RequireRole roles={roles} allowed={['admin']}>
                  <UsersPage />
                </RequireRole>
              }
            />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        )}
      </main>
    </div>
  );
}
