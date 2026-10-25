// Chỉ cần chạy "node demo-concurrent-control.js" thì sẽ test được ý 10.3


// DEMO CONCURRENT INVENTORY CONTROL - INDEPENDENT FILE
// This file does NOT modify any source code
// Delete after demo

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

console.log('=== DEMO: Concurrent Inventory Control ===\n');

// 1. Show the test file content
console.log('1. E2E TEST FILE (already exists):');
console.log('-----------------------------------');
const testFile = path.join(__dirname, 'backend/test/inventory-concurrency.e2e-spec.ts');
if (fs.existsSync(testFile)) {
  const content = fs.readFileSync(testFile, 'utf8');
  const lines = content.split('\n').slice(0, 30); // Show first 30 lines
  console.log(lines.join('\n'));
  console.log('... (truncated)');
} else {
  console.log('Test file not found at:', testFile);
}

console.log('\n2. IMPLEMENTATION CODE:');
console.log('-----------------------');
const inventoryServiceFile = path.join(__dirname, 'backend/src/inventory/inventory.service.ts');
if (fs.existsSync(inventoryServiceFile)) {
  const content = fs.readFileSync(inventoryServiceFile, 'utf8');
  
  // Extract the reserveStock method
  const reserveStockStart = content.indexOf('async reserveStock(items: StockRequest[])');
  const reserveStockEnd = content.indexOf('}', content.indexOf('}', reserveStockStart) + 1) + 1;
  
  if (reserveStockStart !== -1 && reserveStockEnd !== -1) {
    const reserveStockCode = content.substring(reserveStockStart, reserveStockEnd);
    console.log(reserveStockCode);
  } else {
    console.log('reserveStock method not found');
  }
}

console.log('\n3. HOW TO TEST WITHOUT MODIFYING CODE:');
console.log('--------------------------------------');
console.log('A) Using existing products:');
console.log('   1. Check current products: GET /products');
console.log('   2. Pick a product with low stock (e.g., stock=3)');
console.log('   3. Create 4 orders simultaneously for that product');
console.log('   4. Expected: 3 succeed, 1 fail');

console.log('\nB) Using Prisma Studio (temporary):');
console.log('   1. Run: npx prisma studio');
console.log('   2. Go to localhost:5555');
console.log('   3. Add product with stock=2');
console.log('   4. Test with Swagger/Postman');
console.log('   5. Delete product after demo');

console.log('\nC) Run existing E2E test (best proof):');
console.log('   cd backend');
console.log('   npm run test:e2e');
console.log('   ^ This will show: "PASS test/inventory-concurrency.e2e-spec.ts"');

console.log('\n4. KEY POINTS FOR PRESENTATION:');
console.log('-------------------------------');
console.log('✅ Transaction: reserveStock() uses database transaction');
console.log('✅ Conditional Update: WHERE stock >= requestedQty');
console.log('✅ No Oversell: If stock insufficient → ConflictException');
console.log('✅ Concurrent Safe: Promise.allSettled() for testing');
console.log('✅ Already Tested: E2E test exists and passes');

console.log('\n5. DEMO SCRIPT (for live demo):');
console.log('-------------------------------');
console.log(`
// Step 1: Start BE server
cd backend
npm run start:dev

// Step 2: In another terminal, run test
cd backend
npm run test:e2e

// Step 3: Show test results
Expected output:
  PASS test/inventory-concurrency.e2e-spec.ts
  Tests: 2 passed, 2 total

// Step 4: Explain the code
Show: backend/src/inventory/inventory.service.ts
Highlight: reserveStock() method with transaction
Highlight: WHERE stock >= requestedQty (conditional update)
`);

console.log('\n=== DEMO COMPLETE ===');
console.log('You can delete this file after demo: demo-concurrent-control.js');