-- CreateTable
CREATE TABLE "TodayActionDismissal" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "actionKey" TEXT NOT NULL,
    "dayYmd" TEXT NOT NULL,
    "dismissedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dismissedById" TEXT,

    CONSTRAINT "TodayActionDismissal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TodayActionDismissal_organizationId_actionKey_dayYmd_key" ON "TodayActionDismissal"("organizationId", "actionKey", "dayYmd");

-- CreateIndex
CREATE INDEX "TodayActionDismissal_organizationId_dayYmd_idx" ON "TodayActionDismissal"("organizationId", "dayYmd");

-- AddForeignKey
ALTER TABLE "TodayActionDismissal" ADD CONSTRAINT "TodayActionDismissal_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TodayActionDismissal" ADD CONSTRAINT "TodayActionDismissal_dismissedById_fkey" FOREIGN KEY ("dismissedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;