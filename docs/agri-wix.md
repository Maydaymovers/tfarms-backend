# Connecting the Wix container listings

Call TFarms from Wix **backend** code (Velo), not from the page: browser calls from
the Wix site are blocked by CORS, which this change leaves as it was. No API key
is needed for a rental request.

`backend/agri.web.js`

```js
import { Permissions, webMethod } from 'wix-web-module';
import { fetch } from 'wix-fetch';

export const sendRentalRequest = webMethod(Permissions.Anyone, async (form) => {
  const res = await fetch('https://api.tfarmsdigitalbank.com/api/agri/rental-requests', {
    method: 'post',
    headers: { 'content-type': 'application/json' },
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
