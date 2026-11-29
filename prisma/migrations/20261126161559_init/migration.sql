-- CreateTable
CREATE TABLE "Invoice" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "invoiceNumber" TEXT NOT NULL,
    "customerName" TEXT NOT NULL,
    "customerCode" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'usd',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "stripeSessionId" TEXT,
    "clearingDocNumber" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ClearingDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clearingDocNumber" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "paymentProviderRef" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "clearedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClearingDocument_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "JournalEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "clearingDocumentId" TEXT NOT NULL,
    "glAccount" TEXT NOT NULL,
    "postingType" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "JournalEntry_clearingDocumentId_fkey" FOREIGN KEY ("clearingDocumentId") REFERENCES "ClearingDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WebhookEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "providerEventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "IntegrationLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "direction" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "referenceNumber" TEXT NOT NULL,
    "httpStatus" INTEGER NOT NULL,
    "requestPayload" TEXT NOT NULL,
    "responsePayload" TEXT NOT NULL,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "Invoice_invoiceNumber_key" ON "Invoice"("invoiceNumber");

-- CreateIndex
CREATE INDEX "Invoice_status_idx" ON "Invoice"("status");

-- CreateIndex
CREATE INDEX "Invoice_stripeSessionId_idx" ON "Invoice"("stripeSessionId");

-- CreateIndex
CREATE UNIQUE INDEX "ClearingDocument_clearingDocNumber_key" ON "ClearingDocument"("clearingDocNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ClearingDocument_invoiceId_key" ON "ClearingDocument"("invoiceId");

-- CreateIndex
CREATE INDEX "JournalEntry_clearingDocumentId_idx" ON "JournalEntry"("clearingDocumentId");

-- CreateIndex
CREATE INDEX "JournalEntry_glAccount_idx" ON "JournalEntry"("glAccount");

-- CreateIndex
CREATE UNIQUE INDEX "WebhookEvent_providerEventId_key" ON "WebhookEvent"("providerEventId");

-- CreateIndex
CREATE INDEX "WebhookEvent_eventType_idx" ON "WebhookEvent"("eventType");

-- CreateIndex
CREATE INDEX "IntegrationLog_direction_idx" ON "IntegrationLog"("direction");

-- CreateIndex
CREATE INDEX "IntegrationLog_referenceNumber_idx" ON "IntegrationLog"("referenceNumber");
