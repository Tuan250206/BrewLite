import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CreateOrderDto } from './dto/create-order.dto';
import { OrdersService } from './orders.service';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';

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
