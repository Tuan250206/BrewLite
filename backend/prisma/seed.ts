import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const products = [
    {
      name: 'Cà phê sữa',
      price: 35000,
      imageUrl: '/images/ca-phe-sua.jpg',
      stock: 20,
    },
    {
      name: 'Americano',
      price: 40000,
      imageUrl: '/images/americano.jpg',
      stock: 20,
    },
    {
      name: 'Cappuccino',
      price: 45000,
      imageUrl: '/images/cappuccino.jpg',
      stock: 20,
    },
    {
      name: 'Trà đào',
      price: 39000,
      imageUrl: '/images/tra-dao.jpg',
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
                stock: product.stock,
            },
        });
    } else {
        await prisma.product.create({
        data: product,
        });
    }
    }
    console.log('Đã thêm 4 sản phẩm mẫu');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });