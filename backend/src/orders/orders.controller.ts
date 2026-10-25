import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { CreateOrderDto } from './dto/create-order.dto';
import { OrdersService } from './orders.service';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { OrderStatus } from './order-status.enum';

type AuthenticatedRequest = Request & {
  user: { userId: string; email: string };
};

@Controller('orders')
@UseGuards(JwtAuthGuard)
@ApiTags('Orders')
@ApiBearerAuth()
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  @ApiOperation({ summary: 'Create an order from cart items' })
  create(@Req() request: AuthenticatedRequest, @Body() dto: CreateOrderDto) {
    return this.ordersService.create(request.user.userId, dto);
  }

  @Get('me')
  @ApiOperation({ summary: 'Get the current user order history' })
  findMine(@Req() request: AuthenticatedRequest) {
    return this.ordersService.findMine(request.user.userId);
  }

  @Get('admin/all')
  @UseGuards(StaffAuthGuard)
  @ApiOperation({ summary: 'List all customer orders for staff' })
  findAllForStaff() {
    return this.ordersService.findAllForStaff();
  }

  @Patch('admin/:id/status')
  @UseGuards(StaffAuthGuard)
  @ApiOperation({ summary: 'Update an order status as staff' })
  updateStatusForStaff(
    @Param('id') id: string,
    @Body('status') status: OrderStatus,
  ) {
    return this.ordersService.updateStatusForStaff(id, status);
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Update order status' })
  updateStatus(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body('status') status: OrderStatus,
  ) {
    return this.ordersService.updateStatus(request.user.userId, id, status);
  }
  
  @Patch(':id/retry-payment')
  @ApiOperation({ summary: 'Return a failed payment order to pending' })
  retryPayment(
    @Req() request: AuthenticatedRequest,
    @Param('id') orderId: string,
  ) {
    return this.ordersService.retryPayment(request.user.userId, orderId);
  }

  @Patch(':id/cancel')
  @ApiOperation({ summary: 'Cancel an order' })
  cancel(
    @Req() request: AuthenticatedRequest,
    @Param('id') orderId: string,
  ) {
    return this.ordersService.cancel(request.user.userId, orderId);
  }
}
