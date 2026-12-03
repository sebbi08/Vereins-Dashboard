-- AlterTable
ALTER TABLE "InvoiceRecipient" ADD COLUMN "accountHolder" TEXT;
ALTER TABLE "InvoiceRecipient" ADD COLUMN "bic" TEXT;
ALTER TABLE "InvoiceRecipient" ADD COLUMN "iban" TEXT;
ALTER TABLE "InvoiceRecipient" ADD COLUMN "mandateReference" TEXT;
ALTER TABLE "InvoiceRecipient" ADD COLUMN "mandateSignatureDate" TEXT;

-- CreateTable
CREATE TABLE "DirectDebitExport" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "messageId" TEXT NOT NULL,
    "collectionDate" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Invoice" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "number" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "runningNumber" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'AKTIV',
    "recipientId" INTEGER NOT NULL,
    "invoiceDate" DATETIME NOT NULL,
    "paid" BOOLEAN NOT NULL DEFAULT false,
    "emailSubject" TEXT,
    "emailBody" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "directDebitExportId" INTEGER,
    "directDebitAmountCents" INTEGER,
    CONSTRAINT "Invoice_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "InvoiceRecipient" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Invoice_directDebitExportId_fkey" FOREIGN KEY ("directDebitExportId") REFERENCES "DirectDebitExport" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Invoice" ("createdAt", "emailBody", "emailSubject", "id", "invoiceDate", "number", "paid", "recipientId", "runningNumber", "status", "year") SELECT "createdAt", "emailBody", "emailSubject", "id", "invoiceDate", "number", "paid", "recipientId", "runningNumber", "status", "year" FROM "Invoice";
DROP TABLE "Invoice";
ALTER TABLE "new_Invoice" RENAME TO "Invoice";
CREATE UNIQUE INDEX "Invoice_number_key" ON "Invoice"("number");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "DirectDebitExport_messageId_key" ON "DirectDebitExport"("messageId");
