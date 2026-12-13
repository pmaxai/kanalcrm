import { useNavigate, useParams } from 'react-router';
import { useCreateCustomer, useCustomer, useUpdateCustomer } from '../../api/queries';
import { CustomerForm, emptyCustomer, fromCustomer } from './CustomerForm';

export function NewCustomerPage() {
  const navigate = useNavigate();
  const create = useCreateCustomer();

  return (
    <section>
      <h1>Neuer Kunde</h1>
      <CustomerForm
        initial={emptyCustomer()}
        pending={create.isPending}
        error={create.error}
        cancelTo="/kunden"
        onSubmit={(input) =>
          create.mutate(input, { onSuccess: (customer) => navigate(`/kunden/${customer.id}`) })
        }
      />
    </section>
  );
}

export function EditCustomerPage() {
  const { customerId = '' } = useParams();
  const navigate = useNavigate();
  const customer = useCustomer(customerId);
  const update = useUpdateCustomer(customerId);

  if (customer.isPending) return <p role="status">Kunde wird geladen …</p>;
  if (customer.isError) {
    return (
      <section>
        <h1>Kunde nicht verfügbar</h1>
        <p role="alert">Der Kunde konnte nicht geladen werden. Bitte später erneut versuchen.</p>
      </section>
    );
  }

  const { version, displayName } = customer.data;
  return (
    <section>
      <h1>{displayName} bearbeiten</h1>
      <CustomerForm
        // Ein neuer Stand vom Server beginnt ein neues Formular.
        key={version}
        initial={fromCustomer(customer.data)}
        pending={update.isPending}
        error={update.error}
        cancelTo={`/kunden/${customerId}`}
        reloadTo={`/kunden/${customerId}`}
        onSubmit={(input) =>
          update.mutate(
            { ...input, version },
            // Bei 409 bleiben die Eingaben stehen; der Hinweis führt zum aktuellen Stand.
            { onSuccess: () => navigate(`/kunden/${customerId}`) },
          )
        }
      />
    </section>
  );
}
