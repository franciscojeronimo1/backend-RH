-- Fila opcional de cobrança pelo WhatsApp.
ALTER TABLE "GymSettings" ADD COLUMN "billingQueueEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "billingIncludePix" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "billingIncludePlans" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "billingStages" INTEGER[] DEFAULT ARRAY[-3, 0, 3]::INTEGER[];

ALTER TABLE "Member" ADD COLUMN "billingOptOut" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "BillingReminder" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "targetKey" TEXT NOT NULL,
    "stage" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingReminder_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BillingReminder_memberId_idx" ON "BillingReminder"("memberId");
CREATE UNIQUE INDEX "BillingReminder_organizationId_targetKey_stage_key" ON "BillingReminder"("organizationId", "targetKey", "stage");

ALTER TABLE "BillingReminder" ADD CONSTRAINT "BillingReminder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BillingReminder" ADD CONSTRAINT "BillingReminder_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE;
