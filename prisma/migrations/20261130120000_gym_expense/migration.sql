-- CreateEnum
CREATE TYPE "GymExpenseCategory" AS ENUM ('RENT', 'PAYROLL', 'UTILITIES', 'EQUIPMENT', 'MAINTENANCE', 'SUPPLIES', 'MARKETING', 'TAXES', 'OTHER');

-- CreateTable
CREATE TABLE "GymExpense" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "description" TEXT NOT NULL,
    "category" "GymExpenseCategory" NOT NULL DEFAULT 'OTHER',
    "paidOn" DATE NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GymExpense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GymExpense_organizationId_paidOn_idx" ON "GymExpense"("organizationId", "paidOn");

-- AddForeignKey
ALTER TABLE "GymExpense" ADD CONSTRAINT "GymExpense_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GymExpense" ADD CONSTRAINT "GymExpense_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;