# Future Feature Notes: Custom Data Types & Dynamic Fields

> **Status:** Deferred (Planned for future release)  
> **Reference Implementation:** `f:\BlueNova\Expense Tracker\src\components\CustomFieldsManager.tsx` & `src\app\api\custom-fields\route.ts`

---

## 1. Goal & Business Value
Allow each store owner on **BlueNova Billing System** to define **custom metadata fields** on core records—without code changes—tailored to their industry (`shared/industryProfiles.json`):

- **Pharma:** *Doctor Name*, *Prescription No.*, *Patient Age*
- **Electronics / Electrical:** *Technician Name*, *Installation Address*, *Warranty Card Ref*
- **Apparel / General:** *Alteration Notes*, *Salesman Commission Code*, *Vehicle / Transport No.*
- **Customers / Suppliers:** *Drug License Expiry*, *Credit Limit Days*, *Delivery Route*

---

## 2. Proposed Data Model (MongoDB / Mongoose)

### A. `CustomFieldDefinition` (`server/models/CustomFieldDefinition.js`)
Every record stays strictly isolated by `storeId`:
```js
{
  storeId: ObjectId,        // Required, indexed (tenant isolation)
  entity: 'invoice' | 'product' | 'customer' | 'supplier',
  fieldKey: String,         // e.g. "doctor_name" (unique per storeId + entity)
  label: String,            // Display label, e.g. "Doctor Name"
  fieldType: 'TEXT' | 'NUMBER' | 'DATE' | 'SELECT' | 'BOOLEAN',
  options: [String],        // Used when fieldType === 'SELECT'
  isRequired: Boolean,
  showOnPrint: Boolean,     // Whether to print this field on A4/Thermal bills
  sortOrder: Number,
  active: Boolean
}
```

### B. Storing Values on Existing Models
Add a single `customData: { type: Map, of: Schema.Types.Mixed, default: {} }` field to:
- `Invoice.js`
- `Product.js`
- `Customer.js`
- `Supplier.js`

---

## 3. API Routes (`server/routes/customFields.js`)
- `GET /api/custom-fields?entity=invoice` — List active custom field definitions for the signed-in store.
- `POST /api/custom-fields` (`owner` only) — Create a new custom field definition (auto-generate safe `fieldKey` slug).
- `PUT /api/custom-fields/:id` (`owner` only) — Update label, options, `isRequired`, `showOnPrint`, or `active`.
- `DELETE /api/custom-fields/:id` (`owner` only) — Soft-deactivate (`active: false`) if any historical records already store values for it (preserving audit integrity).

---

## 4. UI Integration Plan (`client/src/`)
1. **Settings Tab (`SettingsAndBackupScreen.jsx`):** Add a "Custom Fields" section modeled after `Expense Tracker/src/components/CustomFieldsManager.tsx` where owners can pick the entity (`Invoices`, `Items`, `Customers`) and add/reorder/toggle fields.
2. **Dynamic Form Renderer (`ui.jsx`):** Create a reusable `<CustomFieldsInputs fields={...} value={customData} onChange={...} />` helper (like `renderCustomFieldInput` in `LedgerWorkspace.tsx`) for `GenerateBillScreen.jsx`, `ItemsScreen.jsx`, and `BuyersDirectoryScreen.jsx`.
3. **Print & Export (`DocPrint.jsx` & `ExcelTools.jsx`):** Render fields with `showOnPrint: true` in the invoice header/footer block and include them as extra columns in Excel exports.
