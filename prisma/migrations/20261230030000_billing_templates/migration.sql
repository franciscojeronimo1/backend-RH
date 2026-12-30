-- Textos personalizados da fila de cobrança (null = texto padrão).
ALTER TABLE "GymSettings" ADD COLUMN "billingTemplateUpcoming" TEXT,
ADD COLUMN "billingTemplateOverdue" TEXT,
ADD COLUMN "billingTemplatePlan" TEXT;
