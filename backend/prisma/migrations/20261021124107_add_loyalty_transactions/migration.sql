-- CreateEnum
CREATE TYPE "LoyaltyTransactionType" AS ENUM ('EARN', 'REDEEM', 'REDEEM_REFUND', 'EARN_REVERSAL');

-- CreateEnum
CREATE TYPE "LoyaltyTransactionStatus" AS ENUM ('RESERVED', 'POSTED', 'RELEASED');

-- CreateTable
CREATE TABLE "LoyaltyTransaction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "orderId" TEXT,
    "paymentId" TEXT,
    "type" "LoyaltyTransactionType" NOT NULL,
    "status" "LoyaltyTransactionStatus" NOT NULL,
    "pointsDelta" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "reversesTransactionId" TEXT,
    "earnedForOrderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoyaltyTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyTransaction_idempotencyKey_key" ON "LoyaltyTransaction"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyTransaction_reversesTransactionId_key" ON "LoyaltyTransaction"("reversesTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "LoyaltyTransaction_earnedForOrderId_key" ON "LoyaltyTransaction"("earnedForOrderId");

-- CreateIndex
CREATE INDEX "LoyaltyTransaction_userId_createdAt_idx" ON "LoyaltyTransaction"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "LoyaltyTransaction_orderId_idx" ON "LoyaltyTransaction"("orderId");

-- CreateIndex
CREATE INDEX "LoyaltyTransaction_paymentId_idx" ON "LoyaltyTransaction"("paymentId");

-- CreateIndex
CREATE INDEX "LoyaltyTransaction_type_status_idx" ON "LoyaltyTransaction"("type", "status");

-- AddForeignKey
ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_reversesTransactionId_fkey" FOREIGN KEY ("reversesTransactionId") REFERENCES "LoyaltyTransaction"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LoyaltyTransaction" ADD CONSTRAINT "LoyaltyTransaction_earnedForOrderId_fkey" FOREIGN KEY ("earnedForOrderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
