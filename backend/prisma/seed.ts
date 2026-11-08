import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  const staffEmail = process.env.STAFF_EMAIL?.trim().toLowerCase();
  const staffPassword = process.env.STAFF_PASSWORD;
  if (Boolean(staffEmail) !== Boolean(staffPassword)) {
    throw new Error('STAFF_EMAIL and STAFF_PASSWORD must be configured together');
  }

  if (staffEmail && staffPassword) {
    if (staffPassword.length < 8) {
      throw new Error('STAFF_PASSWORD must contain at least 8 characters');
    }
    await prisma.user.upsert({
      where: { email: staffEmail },
      update: {
        passwordHash: await bcrypt.hash(staffPassword, 12),
        role: 'STAFF',
      },
      create: {
        email: staffEmail,
        passwordHash: await bcrypt.hash(staffPassword, 12),
        role: 'STAFF',
      },
    });
    console.log(`Đã tạo/cập nhật tài khoản nhân viên: ${staffEmail}`);
  }

  const products = [
    {
      name: 'Brew Latte',
      price: 59000,
      imageUrl: '/images/brew-latte.png',
      stock: 20,
    },
    {
      name: 'Caramel Cold Brew',
      price: 65000,
      imageUrl: '/images/caramel-cold-brew.png',
      stock: 20,
    },
    {
      name: 'Vanilla Matcha',
      price: 61000,
      imageUrl: '/images/vanilla-matcha.png',
      stock: 20,
    },
    {
      name: 'Berry Fizz',
      price: 55000,
      imageUrl: '/images/berry-fizz.png',
      stock: 20,
    },
    {
      name: 'Mocha Freeze',
      price: 69000,
      imageUrl: '/images/mocha-freeze.png',
      stock: 20,
    },
    {
      name: 'Citrus Bloom',
      price: 57000,
      imageUrl: '/images/citrus-bloom.png',
      stock: 20,
    },
  ];

  for (const product of products) {
    const existingProduct = await prisma.product.findFirst({
        where: { name: product.name },
    });

    if (existingProduct) {
        await prisma.product.update({
        where: { id: existingProduct.id },
            data: {
                price: product.price,
                imageUrl: product.imageUrl,
            },
        });
    } else {
        await prisma.product.create({
        data: product,
        });
    }
    }
    console.log('Đã thêm 6 sản phẩm mẫu');


  // Bảng nguyên liệu theo tài liệu thiết kế (mục 5).
  // stockQty chỉ dùng khi TẠO mới; seed lại không ghi đè tồn thực tế.
  type IngredientSeed = {
    name: string;
    unit: string;
    usageType: 'RECIPE' | 'PACKAGING' | 'SUGAR' | 'ICE';
    perCupQty?: number;
    stockQty: number;
    minStock: number;
    unitCost: number;
  };

  const ingredients: IngredientSeed[] = [
    { name: 'Ly nhựa/giấy', unit: 'cái', usageType: 'PACKAGING', perCupQty: 1, stockQty: 1000, minStock: 200, unitCost: 600 },
    { name: 'Nắp ly', unit: 'cái', usageType: 'PACKAGING', perCupQty: 1, stockQty: 1000, minStock: 200, unitCost: 250 },
    { name: 'Ống hút', unit: 'cái', usageType: 'PACKAGING', perCupQty: 1, stockQty: 1000, minStock: 200, unitCost: 150 },
    { name: 'Túi đựng takeaway', unit: 'cái', usageType: 'PACKAGING', perCupQty: 1, stockQty: 1000, minStock: 200, unitCost: 200 },
    { name: 'Nước đường chuẩn', unit: 'ml', usageType: 'SUGAR', perCupQty: 20, stockQty: 20000, minStock: 3000, unitCost: 10 },
    { name: 'Đá viên', unit: 'g', usageType: 'ICE', perCupQty: 150, stockQty: 50000, minStock: 10000, unitCost: 2 },
    { name: 'Hạt cà phê', unit: 'g', usageType: 'RECIPE', stockQty: 10000, minStock: 2000, unitCost: 220 },
    { name: 'Trà hoa', unit: 'g', usageType: 'RECIPE', stockQty: 3000, minStock: 500, unitCost: 300 },
    { name: 'Matcha', unit: 'g', usageType: 'RECIPE', stockQty: 2000, minStock: 300, unitCost: 800 },
    { name: 'Bột Cacao', unit: 'g', usageType: 'RECIPE', stockQty: 5000, minStock: 1000, unitCost: 200 },
    { name: 'Sữa tươi', unit: 'ml', usageType: 'RECIPE', stockQty: 30000, minStock: 5000, unitCost: 35 },
    { name: 'Sữa đặc', unit: 'ml', usageType: 'RECIPE', stockQty: 10000, minStock: 2000, unitCost: 40 },
    { name: 'Kem béo', unit: 'g', usageType: 'RECIPE', stockQty: 5000, minStock: 1000, unitCost: 120 },
    { name: 'Syrup dâu tây/việt quất', unit: 'ml', usageType: 'RECIPE', stockQty: 5000, minStock: 1000, unitCost: 90 },
    { name: 'Syrup Caramel', unit: 'ml', usageType: 'RECIPE', stockQty: 5000, minStock: 1000, unitCost: 80 },
    { name: 'Syrup Vanilla', unit: 'ml', usageType: 'RECIPE', stockQty: 5000, minStock: 1000, unitCost: 80 },
    { name: 'Soda', unit: 'ml', usageType: 'RECIPE', stockQty: 15000, minStock: 3000, unitCost: 25 },
    { name: 'Nước cốt chanh', unit: 'ml', usageType: 'RECIPE', stockQty: 3000, minStock: 500, unitCost: 40 },
    { name: 'Nước cốt cam', unit: 'ml', usageType: 'RECIPE', stockQty: 3000, minStock: 500, unitCost: 50 },
    { name: 'Nước cốt tắc', unit: 'ml', usageType: 'RECIPE', stockQty: 3000, minStock: 500, unitCost: 40 },
  ];

  for (const { stockQty, ...ingredient } of ingredients) {
    await prisma.ingredient.upsert({
      where: { name: ingredient.name },
      // Không update stockQty: giữ tồn kho thực tế khi chạy seed lại.
      update: ingredient,
      create: { ...ingredient, stockQty },
    });
  }

  // Công thức size M của 6 món (mục 2B).
  const recipes: Array<{ product: string; items: Array<[string, number]> }> = [
    { product: 'Berry Fizz', items: [['Syrup dâu tây/việt quất', 40], ['Soda', 100], ['Nước cốt chanh', 15]] },
    { product: 'Brew Latte', items: [['Hạt cà phê', 25], ['Sữa tươi', 120]] },
    { product: 'Caramel Cold Brew', items: [['Hạt cà phê', 30], ['Syrup Caramel', 20], ['Sữa tươi', 10]] },
    { product: 'Citrus Bloom', items: [['Trà hoa', 5], ['Nước cốt cam', 30], ['Nước cốt tắc', 15]] },
    { product: 'Mocha Freeze', items: [['Hạt cà phê', 20], ['Bột Cacao', 25], ['Sữa tươi', 60], ['Kem béo', 20]] },
    { product: 'Vanilla Matcha', items: [['Matcha', 5], ['Sữa tươi', 100], ['Syrup Vanilla', 15], ['Sữa đặc', 10]] },
  ];

  for (const recipe of recipes) {
    const product = await prisma.product.findFirst({ where: { name: recipe.product } });
    if (!product) {
      console.log(`Bỏ qua công thức ${recipe.product}: chưa có sản phẩm`);
      continue;
    }

    for (const [ingredientName, qtySizeM] of recipe.items) {
      const ingredient = await prisma.ingredient.findUnique({ where: { name: ingredientName } });
      if (!ingredient) {
        console.log(`Bỏ qua nguyên liệu ${ingredientName}: chưa có trong kho`);
        continue;
      }

      await prisma.recipeItem.upsert({
        where: {
          productId_ingredientId: {
            productId: product.id,
            ingredientId: ingredient.id,
          },
        },
        update: { qtySizeM },
        create: { productId: product.id, ingredientId: ingredient.id, qtySizeM },
      });
    }
  }

  const ingredientCount = await prisma.ingredient.count();
  const recipeCount = await prisma.recipeItem.count();
  console.log(`Đã nạp ${ingredientCount} nguyên liệu và ${recipeCount} dòng công thức`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });