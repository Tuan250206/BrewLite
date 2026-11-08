'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, PackagePlus, Pencil } from 'lucide-react';

const API_URL = 'http://localhost:3001';

type UsageType = 'RECIPE' | 'PACKAGING' | 'SUGAR' | 'ICE';

const USAGE_LABELS: Record<UsageType, string> = {
  RECIPE: 'Nguyên liệu của món',
  PACKAGING: 'Bao bì',
  SUGAR: 'Đường',
  ICE: 'Đá',
};

interface IngredientRow {
  id: string;
  name: string;
  unit: string;
  usageType: UsageType;
  perCupQty: number | null;
  stockQty: number;
  minStock: number;
  unitCost: number;
  recipeCount: number;
  belowMinStock: boolean;
}

interface IngredientForm {
  name: string;
  unit: string;
  usageType: UsageType;
  perCupQty: string;
  minStock: string;
  unitCost: string;
}

const emptyForm: IngredientForm = {
  name: '',
  unit: 'g',
  usageType: 'RECIPE',
  perCupQty: '',
  minStock: '0',
  unitCost: '0',
};

const formatQty = (value: number) =>
  new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format(value);

const formatMoney = (value: number) =>
  new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(value);

async function readError(response: Response) {
  const data = await response.json().catch(() => null);
  const message = data?.message;
  return Array.isArray(message)
    ? message.join(', ')
    : message || 'Có lỗi xảy ra. Vui lòng thử lại.';
}

interface RecipeInfo {
  productId: string;
  lines: Array<{ ingredientId: string; qtySizeM: number }>;
}

interface RecipeLineInfo {
  ingredientId: string;
  qtySizeM: number;
}

/**
 * Số ly mà RIÊNG nguyên liệu này còn đủ cho:
 * - bao bì / đường / đá: tồn ÷ định lượng mỗi ly
 * - nguyên liệu của món: min trên các món có dùng nó (tồn ÷ qtySizeM)
 * Không thay cho số ly thật của món (món lấy min của mọi nguyên liệu).
 */
function cupsByIngredientId(
  rows: IngredientRow[],
  recipeLines: RecipeLineInfo[],
): Map<string, number> {
  const result = new Map<string, number>();

  for (const row of rows) {
    if (row.usageType === 'RECIPE') continue;
    if (!row.perCupQty || row.perCupQty <= 0) continue;
    result.set(row.id, Math.floor(row.stockQty / row.perCupQty));
  }

  const stockById = new Map(rows.map((row) => [row.id, row.stockQty]));
  for (const line of recipeLines) {
    if (!(line.qtySizeM > 0)) continue;
    const stock = stockById.get(line.ingredientId);
    if (stock === undefined) continue;
    const cups = Math.floor(stock / line.qtySizeM);
    const current = result.get(line.ingredientId);
    if (current === undefined || cups < current) {
      result.set(line.ingredientId, cups);
    }
  }

  return result;
}

function CupsCell({ cups }: { cups: number | undefined }) {
  if (cups === undefined) {
    return <span className="text-stone-400">—</span>;
  }
  if (cups <= 0) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-red-700">
        <AlertTriangle size={14} /> 0 ly — chặn bán
      </span>
    );
  }
  return <span className="text-stone-600">{formatQty(cups)} ly</span>;
}

export default function InventoryManager({ token }: { token: string }) {
  const [rows, setRows] = useState<IngredientRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState<IngredientForm>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [recipeLines, setRecipeLines] = useState<RecipeLineInfo[]>([]);
  const [stockDialog, setStockDialog] = useState<{
    row: IngredientRow;
    quantity: string;
  } | null>(null);
  const [working, setWorking] = useState(false);

  const requestHeaders = useCallback(
    () => ({
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    }),
    [token],
  );

  const reload = () => setReloadKey((key) => key + 1);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      setLoading(true);
      setError('');
      try {
        const [ingredientResponse, recipeResponse] = await Promise.all([
          fetch(`${API_URL}/inventory/ingredients`, {
            headers: requestHeaders(),
          }),
          fetch(`${API_URL}/inventory/recipes`, { headers: requestHeaders() }),
        ]);
        if (!ingredientResponse.ok) {
          throw new Error(await readError(ingredientResponse));
        }
        if (!recipeResponse.ok) {
          throw new Error(await readError(recipeResponse));
        }

        const data = (await ingredientResponse.json()) as IngredientRow[];
        const recipeData = (await recipeResponse.json()) as RecipeInfo[];
        if (active) {
          setRows(data);
          setRecipeLines(
            recipeData.flatMap((recipe) =>
              recipe.lines.map((line) => ({
                ingredientId: line.ingredientId,
                qtySizeM: line.qtySizeM,
              })),
            ),
          );
        }
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Không thể tải danh sách nguyên liệu.',
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [requestHeaders, reloadKey]);

  const resetForm = () => {
    setForm(emptyForm);
    setEditingId(null);
  };

  const startEdit = (row: IngredientRow) => {
    setEditingId(row.id);
    setForm({
      name: row.name,
      unit: row.unit,
      usageType: row.usageType,
      perCupQty: row.perCupQty === null ? '' : String(row.perCupQty),
      minStock: String(row.minStock),
      unitCost: String(row.unitCost),
    });
    setError('');
    setNotice('');
  };

  const submitForm = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingId) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        unit: form.unit.trim(),
        minStock: Number(form.minStock || 0),
        unitCost: Number(form.unitCost || 0),
      };
      if (form.usageType !== 'RECIPE') {
        payload.perCupQty = Number(form.perCupQty || 0);
      }

      const response = await fetch(
        `${API_URL}/inventory/ingredients/${editingId}`,
        {
          method: 'PATCH',
          headers: requestHeaders(),
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) throw new Error(await readError(response));

      setNotice('Đã lưu thay đổi.');
      resetForm();
      reload();
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Không thể lưu nguyên liệu.',
      );
    } finally {
      setSaving(false);
    }
  };

  const submitStock = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!stockDialog) return;

    const quantity = Number(stockDialog.quantity);
    if (!Number.isFinite(quantity) || quantity === 0) {
      setError('Số lượng phải khác 0.');
      return;
    }

    setWorking(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(
        `${API_URL}/inventory/ingredients/${stockDialog.row.id}/stock`,
        {
          method: 'POST',
          headers: requestHeaders(),
          body: JSON.stringify({
            quantity,
            reason: quantity < 0 ? 'ADJUSTMENT' : 'RESTOCK',
          }),
        },
      );

      const updated = (await response.json()) as {
        name: string;
        stockQty: number;
        unit: string;
      };
      setNotice(
        `${updated.name}: tồn mới ${formatQty(updated.stockQty)} ${updated.unit}.`,
      );
      setStockDialog(null);
      reload();
    } catch (stockError) {
      setError(
        stockError instanceof Error
          ? stockError.message
          : 'Không thể cập nhật tồn kho.',
      );
    } finally {
      setWorking(false);
    }
  };

  const cupsMap = cupsByIngredientId(rows, recipeLines);

  return (
    <section>
      <p className="text-sm font-semibold uppercase tracking-wider text-amber-800">
        Kho hàng
      </p>
      <h1 className="mt-1 text-3xl font-bold">Quản lý tồn kho</h1>
      <p className="mt-3 max-w-2xl text-stone-600">
        Tồn kho được tính theo nguyên liệu. Số ly còn bán được của mỗi món là
        nguyên liệu khan hiếm nhất, không phải con số nhập tay.
      </p>
      <p className="mt-2 max-w-2xl text-sm text-stone-500">
        Mỗi số là số ly mà <strong>riêng nguyên liệu đó</strong> còn đủ. Một món
        cần đủ mọi nguyên liệu, nên số ly bán được của món là số nhỏ nhất trong
        công thức.
      </p>
      {notice && (
        <p
          role="status"
          className="mt-5 border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          {notice}
        </p>
      )}

      {editingId && (
        <form
          onSubmit={submitForm}
          className="mt-6 grid gap-4 border border-stone-200 bg-white p-5 shadow-sm sm:grid-cols-2 xl:grid-cols-3"
        >
        <label className="text-sm font-medium text-stone-700">
          Tên nguyên liệu
          <input
            required
            maxLength={100}
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            className="mt-1 block w-full border border-stone-300 px-3 py-2"
            placeholder="Sữa tươi"
          />
        </label>
        <label className="text-sm font-medium text-stone-700">
          Đơn vị
          <input
            required
            maxLength={10}
            value={form.unit}
            onChange={(event) => setForm({ ...form, unit: event.target.value })}
            className="mt-1 block w-full border border-stone-300 px-3 py-2"
            placeholder="g / ml / cái"
          />
        </label>
        {form.usageType !== 'RECIPE' && (
          <label className="text-sm font-medium text-stone-700">
            Định lượng mỗi ly
            <input
              required
              type="number"
              min="0.001"
              step="0.001"
              value={form.perCupQty}
              onChange={(event) =>
                setForm({ ...form, perCupQty: event.target.value })
              }
              className="mt-1 block w-full border border-stone-300 px-3 py-2"
              placeholder="150"
            />
          </label>
        )}
        <label className="text-sm font-medium text-stone-700">
          Tồn tối thiểu
          <input
            type="number"
            min="0"
            step="0.001"
            value={form.minStock}
            onChange={(event) =>
              setForm({ ...form, minStock: event.target.value })
            }
            className="mt-1 block w-full border border-stone-300 px-3 py-2"
          />
        </label>
        <label className="text-sm font-medium text-stone-700">
          Giá vốn / đơn vị
          <input
            type="number"
            min="0"
            step="0.01"
            value={form.unitCost}
            onChange={(event) =>
              setForm({ ...form, unitCost: event.target.value })
            }
            className="mt-1 block w-full border border-stone-300 px-3 py-2"
          />
        </label>
        <div className="flex gap-2 sm:col-span-2 xl:col-span-3">
          <button
            type="submit"
            disabled={saving}
            className="bg-[#1b120d] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#33251d] disabled:opacity-60"
          >
            {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
          </button>
        </div>
        </form>
      )}

      <div className="mt-6 overflow-x-auto border border-stone-200 bg-white shadow-sm">
        {loading ? (
          <p className="p-8 text-center text-stone-500">
            Đang tải nguyên liệu...
          </p>
        ) : rows.length === 0 ? (
          <p className="p-8 text-center text-stone-500">
            Chưa có nguyên liệu nào trong hệ thống.
          </p>
        ) : (
          <table className="w-full min-w-[1080px] text-left text-sm">
            <thead className="bg-stone-100 text-xs uppercase text-stone-600">
              <tr>
                <th className="px-4 py-3">Nguyên liệu</th>
                <th className="px-4 py-3">Loại</th>
                <th className="px-4 py-3">Mỗi ly</th>
                <th className="px-4 py-3">Tồn kho</th>
                <th className="px-4 py-3">Tối thiểu</th>
                <th className="px-4 py-3">Còn đủ cho</th>
                <th className="px-4 py-3">Giá vốn</th>
                <th className="px-4 py-3">Công thức</th>
                <th className="px-4 py-3">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {rows.map((row) => (
                <tr key={row.id} className={row.stockQty <= 0 ? 'bg-red-100/70' : row.belowMinStock ? 'bg-red-50/60' : ''}>
                  <td className="px-4 py-4 font-medium">
                    {row.name}
                    <span className="ml-2 text-xs text-stone-500">
                      {row.unit}
                    </span>
                  </td>
                  <td className="px-4 py-4 text-stone-600">
                    {USAGE_LABELS[row.usageType]}
                  </td>
                  <td className="px-4 py-4">
                    {row.perCupQty === null ? '—' : formatQty(row.perCupQty)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-4 font-semibold">
                    {formatQty(row.stockQty)}
                    {row.stockQty <= 0 ? (
                      <span className="ml-2 inline-flex items-center gap-1 rounded bg-red-700 px-1.5 py-0.5 text-xs font-semibold text-white">
                        <AlertTriangle size={14} /> hết hàng
                      </span>
                    ) : (
                      row.belowMinStock && (
                        <span className="ml-2 inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                          <AlertTriangle size={14} /> sắp hết
                        </span>
                      )
                    )}
                  </td>
                  <td className="px-4 py-4 text-stone-600">
                    {formatQty(row.minStock)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-4">
                    <CupsCell cups={cupsMap.get(row.id)} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-4 text-stone-600">
                    {formatMoney(row.unitCost)}
                  </td>
                  <td className="px-4 py-4 text-stone-600">
                    {row.recipeCount > 0 ? `${row.recipeCount} món` : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-4">
                    <button
                      type="button"
                      onClick={() =>
                        setStockDialog({
                          row,
                          quantity: '',
                        })
                      }
                      className="mr-3 inline-flex items-center gap-1 font-semibold text-amber-900 hover:underline"
                    >
                      <PackagePlus size={16} /> Nhập kho
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(row)}
                      className="mr-3 inline-flex items-center gap-1 font-semibold text-amber-900 hover:underline"
                    >
                      <Pencil size={16} /> Sửa
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {stockDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setStockDialog(null);
          }}
        >
          <form
            onSubmit={submitStock}
            className="w-full max-w-md bg-white p-6 shadow-2xl"
          >
            <h2 className="text-xl font-bold">
              Cập nhật tồn: {stockDialog.row.name}
            </h2>
            <p className="mt-1 text-sm text-stone-500">
              Hiện có {formatQty(stockDialog.row.stockQty)}{' '}
              {stockDialog.row.unit}
            </p>

            <label className="mt-4 block text-sm font-medium text-stone-700">
              Số lượng ({stockDialog.row.unit})
              <input
                required
                type="number"
                step="0.001"
                value={stockDialog.quantity}
                onChange={(event) =>
                  setStockDialog({ ...stockDialog, quantity: event.target.value })
                }
                className="mt-1 block w-full border border-stone-300 px-3 py-2"
                placeholder="1000 hoặc -50"
                autoFocus
              />
            </label>
            <p className="mt-2 text-xs text-stone-500">
              Số dương: nhập thêm hàng. Số âm: giảm tồn (kiểm kho hoặc nhập nhầm).
            </p>

            <div className="mt-5 flex gap-2">
              <button
                type="submit"
                disabled={working}
                className="bg-[#1b120d] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#33251d] disabled:opacity-60"
              >
                {working ? 'Đang lưu...' : 'Lưu'}
              </button>
              <button
                type="button"
                onClick={() => setStockDialog(null)}
                className="border border-stone-300 px-5 py-2.5 text-sm font-semibold hover:bg-stone-50"
              >
                Đóng
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}