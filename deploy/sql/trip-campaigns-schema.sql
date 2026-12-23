-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "whatsappOptOut" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "erpTripId" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "WarehouseBelt" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "WarehouseBelt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RouteTown" (
    "id" TEXT NOT NULL,
    "beltCode" TEXT NOT NULL,
    "townRaw" TEXT NOT NULL,
    "townNormalized" TEXT NOT NULL,
    "townAliases" TEXT NOT NULL DEFAULT '[]',
    "routeCode" TEXT NOT NULL DEFAULT '',
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "RouteTown_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerLocationMapping" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "townRaw" TEXT NOT NULL DEFAULT '',
    "townNormalized" TEXT NOT NULL DEFAULT '',
    "beltCode" TEXT NOT NULL DEFAULT 'UNMAPPED',
    "routeCode" TEXT NOT NULL DEFAULT '',
    "matchMethod" TEXT NOT NULL DEFAULT '',
    "matchConfidence" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "isManualOverride" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerLocationMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ErpTripEvent" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL DEFAULT 'trip.dispatched',
    "firmId" TEXT NOT NULL DEFAULT '',
    "tripId" TEXT NOT NULL DEFAULT '',
    "tripNumber" TEXT NOT NULL DEFAULT '',
    "routeId" TEXT NOT NULL DEFAULT '',
    "routeCode" TEXT NOT NULL DEFAULT '',
    "routeName" TEXT NOT NULL DEFAULT '',
    "warehouseCode" TEXT NOT NULL DEFAULT '',
    "beltCode" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'DISPATCHED',
    "dispatchedAt" TIMESTAMP(3),
    "townsJson" TEXT NOT NULL DEFAULT '[]',
    "rawPayload" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "processingStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "processingError" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "ErpTripEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsappCampaign" (
    "id" TEXT NOT NULL,
    "tripEventId" TEXT NOT NULL,
    "erpTripId" TEXT NOT NULL DEFAULT '',
    "tripNumber" TEXT NOT NULL DEFAULT '',
    "routeCode" TEXT NOT NULL DEFAULT '',
    "routeName" TEXT NOT NULL DEFAULT '',
    "warehouseCode" TEXT NOT NULL DEFAULT '',
    "beltCode" TEXT NOT NULL DEFAULT '',
    "templateName" TEXT NOT NULL DEFAULT 'trip_dispatch_alert',
    "totalTargetCustomers" INTEGER NOT NULL DEFAULT 0,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "WhatsappCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TripNotificationLog" (
    "id" TEXT NOT NULL,
    "tripEventId" TEXT NOT NULL DEFAULT '',
    "erpTripId" TEXT NOT NULL DEFAULT '',
    "customerId" TEXT NOT NULL,
    "whatsappNumber" TEXT NOT NULL DEFAULT '',
    "campaignId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TripNotificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CallbackRequest" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL DEFAULT '',
    "customerName" TEXT NOT NULL DEFAULT '',
    "mobileNumber" TEXT NOT NULL DEFAULT '',
    "town" TEXT NOT NULL DEFAULT '',
    "erpTripId" TEXT NOT NULL DEFAULT '',
    "tripNumber" TEXT NOT NULL DEFAULT '',
    "routeCode" TEXT NOT NULL DEFAULT '',
    "warehouseCode" TEXT NOT NULL DEFAULT '',
    "beltCode" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "assignedManagerId" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CallbackRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WhatsappMessageLog" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL DEFAULT '',
    "notificationLogId" TEXT NOT NULL DEFAULT '',
    "customerId" TEXT NOT NULL DEFAULT '',
    "whatsappNumber" TEXT NOT NULL DEFAULT '',
    "provider" TEXT NOT NULL DEFAULT 'baileys-qr',
    "providerMessageId" TEXT NOT NULL DEFAULT '',
    "messageTemplate" TEXT NOT NULL DEFAULT 'trip_dispatch_alert',
    "variablesJson" TEXT NOT NULL DEFAULT '{}',
    "sendStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "deliveryStatus" TEXT NOT NULL DEFAULT '',
    "readStatus" TEXT NOT NULL DEFAULT '',
    "buttonClicked" TEXT NOT NULL DEFAULT 'NONE',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "errorMessage" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsappMessageLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WarehouseBelt_code_key" ON "WarehouseBelt"("code");

-- CreateIndex
CREATE INDEX "RouteTown_townNormalized_idx" ON "RouteTown"("townNormalized");

-- CreateIndex
CREATE UNIQUE INDEX "RouteTown_beltCode_townNormalized_key" ON "RouteTown"("beltCode", "townNormalized");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerLocationMapping_customerId_key" ON "CustomerLocationMapping"("customerId");

-- CreateIndex
CREATE INDEX "CustomerLocationMapping_beltCode_idx" ON "CustomerLocationMapping"("beltCode");

-- CreateIndex
CREATE INDEX "CustomerLocationMapping_routeCode_idx" ON "CustomerLocationMapping"("routeCode");

-- CreateIndex
CREATE UNIQUE INDEX "ErpTripEvent_eventId_key" ON "ErpTripEvent"("eventId");

-- CreateIndex
CREATE INDEX "ErpTripEvent_tripId_idx" ON "ErpTripEvent"("tripId");

-- CreateIndex
CREATE INDEX "ErpTripEvent_processingStatus_receivedAt_idx" ON "ErpTripEvent"("processingStatus", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsappCampaign_tripEventId_key" ON "WhatsappCampaign"("tripEventId");

-- CreateIndex
CREATE INDEX "WhatsappCampaign_erpTripId_idx" ON "WhatsappCampaign"("erpTripId");

-- CreateIndex
CREATE INDEX "TripNotificationLog_campaignId_idx" ON "TripNotificationLog"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "TripNotificationLog_erpTripId_customerId_key" ON "TripNotificationLog"("erpTripId", "customerId");

-- CreateIndex
CREATE INDEX "CallbackRequest_status_createdAt_idx" ON "CallbackRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "WhatsappMessageLog_campaignId_idx" ON "WhatsappMessageLog"("campaignId");

-- CreateIndex
CREATE INDEX "WhatsappMessageLog_customerId_idx" ON "WhatsappMessageLog"("customerId");

-- AddForeignKey
ALTER TABLE "RouteTown" ADD CONSTRAINT "RouteTown_beltCode_fkey" FOREIGN KEY ("beltCode") REFERENCES "WarehouseBelt"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerLocationMapping" ADD CONSTRAINT "CustomerLocationMapping_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripNotificationLog" ADD CONSTRAINT "TripNotificationLog_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "WhatsappCampaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TripNotificationLog" ADD CONSTRAINT "TripNotificationLog_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

