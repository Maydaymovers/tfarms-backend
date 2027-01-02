# Connecting the Wix container listings

Call TFarms from Wix **backend** code (Velo), not from the page: browser calls from
the Wix site are blocked by CORS, which this change leaves as it was. No API key
is needed for a rental request, only the intake secret: the value of
`AGRI_INTAKE_KEY` on tfarms-backend, stored in Wix Secrets Manager under the same name.

`backend/agri.web.js`

```js
import { Permissions, webMethod } from 'wix-web-module';
import { fetch } from 'wix-fetch';
import { getSecret } from 'wix-secrets-backend';

export const sendRentalRequest = webMethod(Permissions.Anyone, async (form) => {
  const res = await fetch('https://api.tfarmsdigitalbank.com/api/agri/rental-requests', {
    method: 'post',
    headers: {
      'content-type': 'application/json',
      'x-agri-intake-key': await getSecret('AGRI_INTAKE_KEY'),
    },
    body: JSON.stringify(form),
  });
  return res.ok;
});
```

Form fields: `customerName`, `email`, `location` (required); `phone`, `wixItemId`
(the CMS item's `_id`), `startDate` (`YYYY-MM-DD`), `durationMonths` and `quantity`
(numbers), `message`.

To match a request to a listing, add each of the six listings on `/agri-admin`
with its Wix item ID. A request with an unknown ID is still saved.

Limits: 30 submissions per hour per calling address and 200 per hour in total.
Wix backend calls can share addresses.

## Stripe (test mode)

1. Stripe dashboard, test mode: copy the secret key (`sk_test_...`).
2. Add a webhook endpoint `https://api.tfarmsdigitalbank.com/api/agri/stripe/webhook`
   for `checkout.session.completed`, `checkout.session.async_payment_succeeded`
   and `checkout.session.async_payment_failed`; copy its signing secret (`whsec_...`).
3. Turn on ACH Direct Debit under payment methods.
4. Add `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` in Railway, tfarms-backend, Variables.

The payment link collects the first month plus delivery. Later months, supplier
payouts, refunds and bank disputes are handled by hand in Stripe.
Do not pay a supplier until the rental shows ACTIVE.

## Supplier dashboard

Read only. Each supplier sees their status, the requests assigned to them and
their own quotes. Needs `AGRI_SUPPLIER_KEY` on tfarms-backend (a new random value,
not the intake key), saved in Wix Secrets Manager under the same name.

`backend/supplier.web.js`

```js
import { Permissions, webMethod } from 'wix-web-module';
import { fetch } from 'wix-fetch';
import { getSecret } from 'wix-secrets-backend';
import { currentMember } from 'wix-members-backend';

const API = 'https://api.tfarmsdigitalbank.com/api/agri/supplier';

// The member ID is read here on the server. Never accept it from the page.
export const supplierData = webMethod(Permissions.SiteMember, async () => {
  const member = await currentMember.getMember();
  const headers = {
    'x-agri-supplier-key': await getSecret('AGRI_SUPPLIER_KEY'),
    'x-wix-member-id': member._id,
  };
  const me = await fetch(`${API}/me`, { headers });
  if (me.status === 404) return { linked: false, accountId: member._id };
  if (!me.ok) throw new Error('Supplier data is not available');
  const requests = await fetch(`${API}/requests`, { headers });
  if (!requests.ok) throw new Error('Supplier data is not available');
  return { linked: true, profile: await me.json(), requests: await requests.json() };
});
```

To link an account: the dashboard shows an unlinked member their `accountId`.
They send it to TFarms, and staff press "Link account" next to the supplier on
`/agri-admin`. Customer details appear only for a VERIFIED supplier's assigned,
open requests.
