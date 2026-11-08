import {
    Body,
    Controller,
    Get,
    Param,
    Patch,
    Post,
    Put,
    Req,
    UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import {
    AdjustStockDto,
    UpdateIngredientDto,
} from './dto/ingredient.dto';
import { InventoryService } from './inventory.service';
import { SaveRecipeDto } from './dto/save-recipe.dto';

type StaffRequest = Request & {
    user: { userId: string; email: string; role: string };
};

@Controller('inventory')
@UseGuards(JwtAuthGuard, StaffAuthGuard)
@ApiTags('Inventory')
@ApiBearerAuth()
export class InventoryController {
    constructor(private readonly inventoryService: InventoryService) {}

    @Get('ingredients')
    @ApiOperation({ summary: 'Danh sách nguyên liệu và tồn kho' })
    listIngredients() {
        return this.inventoryService.listIngredients();
    }

    @Patch('ingredients/:id')
    @ApiOperation({ summary: 'Sửa thông tin nguyên liệu (không sửa tồn kho)' })
    updateIngredient(
        @Param('id') id: string,
        @Body() dto: UpdateIngredientDto,
    ) {
        return this.inventoryService.updateIngredient(id, dto);
    }

    @Post('ingredients/:id/stock')
    @ApiOperation({ summary: 'Nhập kho hoặc điều chỉnh tồn' })
    adjustStock(
        @Param('id') id: string,
        @Body() dto: AdjustStockDto,
        @Req() request: StaffRequest,
    ) {
        return this.inventoryService.adjustStock(
            id,
            dto,
            request.user.userId,
        );
    }

    @Get('recipes')
    @ApiOperation({ summary: 'Danh sách công thức và COGS từng size' })
    listRecipes() {
        return this.inventoryService.listRecipes();
    }

    @Put('recipes/:productId')
    @ApiOperation({ summary: 'Lưu công thức của một món' })
    saveRecipe(
        @Param('productId') productId: string,
        @Body() dto: SaveRecipeDto,
    ) {
        return this.inventoryService.saveRecipe(productId, dto);
    }
}