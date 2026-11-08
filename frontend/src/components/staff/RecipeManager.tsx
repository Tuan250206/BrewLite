'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw, Save } from 'lucide-react';

const API_URL = 'http://localhost:3001';

/** Chỉ dùng để HIỂN THỊ nháp; số chuẩn sau khi lưu do backend trả về. */
const SIZE_FACTORS = { S: 0.8, M: 1, L: 1.25 } as const;

interface RecipeLine {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  stockQty: number;
  qtySizeM: number;
  qtySizeS: number;
  qtySizeL: number;
  costSizeM: number;
}

interface SizeCost {
  size: 'S' | 'M' | 'L';
  price: number;
  cogs: number;
  grossProfit: number;
  marginPercent: number;
}

interface ProductRecipe {
  productId: string;
  productName: string;
  price: number;
  hasRecipe: boolean;
  availableCups: number | null;
  lines: RecipeLine[];
  cost: SizeCost[];
}

interface IngredientOption {
  id: string;
  name: string;
  unit: string;
  usageType: string;
}

interface DraftRow {
  key: string;
  ingredientId: string;
  qtySizeM: string;
}

let keySeed = 0;
const nextKey = () => `row-${(keySeed += 1)}`;

const formatQty = (value: number) =>
  new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(value);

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

const toDraft = (recipe: ProductRecipe): DraftRow[] =>
  recipe.lines.map((line) => ({
    key: nextKey(),
    ingredientId: line.ingredientId,
    qtySizeM: String(line.qtySizeM),
  }));

export default function RecipeManager({ token }: { token: string }) {
  const [recipes, setRecipes] = useState<ProductRecipe[]>([]);
  const [ingredients, setIngredients] = useState<IngredientOption[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<DraftRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const selectedIdRef = useRef('');

  const requestHeaders = useCallback(
    () => ({
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    }),
    [token],
  );

  const loadAll = useCallback(
    async (syncProductId?: string) => {
      const [recipeResponse, ingredientResponse] = await Promise.all([
        fetch(`${API_URL}/inventory/recipes`, { headers: requestHeaders() }),
        fetch(`${API_URL}/inventory/ingredients`, { headers: requestHeaders() }),
      ]);
      if (!recipeResponse.ok) throw new Error(await readError(recipeResponse));
      if (!ingredientResponse.ok) {
        throw new Error(await readError(ingredientResponse));
      }

      const recipeData = (await recipeResponse.json()) as ProductRecipe[];
      const ingredientData =
        (await ingredientResponse.json()) as IngredientOption[];

      setRecipes(recipeData);
      // Chỉ nguyên liệu của món mới được đưa vào công thức.
      setIngredients(
        ingredientData.filter((item) => item.usageType === 'RECIPE'),
      );

      const targetId =
        syncProductId || selectedIdRef.current || recipeData[0]?.productId || '';
      selectedIdRef.current = targetId;
      setSelectedId(targetId);

      const target = recipeData.find((item) => item.productId === targetId);
      setDraft(target ? toDraft(target) : []);
    },
    [requestHeaders],
  );

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(async () => {
      if (!active) return;
      setLoading(true);
      setError('');
      try {
        await loadAll();
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Không thể tải công thức.',
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [loadAll]);

  const selected =
    recipes.find((item) => item.productId === selectedId) ?? null;

  const selectProduct = (productId: string) => {
    selectedIdRef.current = productId;
    setSelectedId(productId);
    const target = recipes.find((item) => item.productId === productId);
    setDraft(target ? toDraft(target) : []);
    setError('');
    setNotice('');
  };

  const updateRow = (key: string, patch: Partial<DraftRow>) => {
    setDraft((rows) =>
      rows.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  };

  const removeRow = (key: string) => {
    setDraft((rows) => rows.filter((row) => row.key !== key));
  };

  const resetDraft = () => {
    if (!selected) return;
    setDraft(toDraft(selected));
    setError('');
    setNotice('');
  };

  const saveRecipe = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;

    const incomplete = draft.some(
      (row) => row.ingredientId && !(Number(row.qtySizeM) > 0),
    );
    if (incomplete) {
      setError('Mỗi dòng đã chọn nguyên liệu phải có định lượng lớn hơn 0.');
      return;
    }

    const items = draft
      .filter((row) => row.ingredientId && Number(row.qtySizeM) > 0)
      .map((row) => ({
        ingredientId: row.ingredientId,
        qtySizeM: Number(row.qtySizeM),
      }));

    if (new Set(items.map((item) => item.ingredientId)).size !== items.length) {
      setError('Một nguyên liệu chỉ được xuất hiện một lần trong công thức.');
      return;
    }

    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(
        `${API_URL}/inventory/recipes/${selected.productId}`,
        {
          method: 'PUT',
          headers: requestHeaders(),
          body: JSON.stringify({ items }),
        },
      );
      if (!response.ok) throw new Error(await readError(response));

      const saved = (await response.json()) as {
        lineCount: number;
        availableCups: number;
      };
      setNotice(
        `Đã lưu ${saved.lineCount} dòng. Số ly còn làm được: ${saved.availableCups}.`,
      );
      await loadAll(selected.productId);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Không thể lưu công thức.',
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section>
      <p className="text-sm font-semibold uppercase tracking-wider text-amber-800">
        Kho hàng
      </p>
      <h1 className="mt-1 text-3xl font-bold">Quản lý công thức</h1>
      <p className="mt-3 max-w-2xl text-stone-600">
        Định lượng nhập theo size M. Size S và L tự suy ra (×0.8 và ×1.25). Bao
        bì, đường, đá không khai ở đây vì đã áp cho mọi món.
      </p>

      {notice && (
        <p
          role="status"
          className="mt-5 border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          {notice}
        </p>
      )}

      <label className="mt-6 block max-w-sm text-sm font-medium text-stone-700">
        Chọn món
        <select
          value={selectedId}
          onChange={(event) => selectProduct(event.target.value)}
          className="mt-1 block w-full border border-stone-300 bg-white px-3 py-2"
        >
          {recipes.map((recipe) => (
            <option key={recipe.productId} value={recipe.productId}>
              {recipe.productName}
            </option>
          ))}
        </select>
      </label>

      {loading ? (
        <p className="mt-6 border border-stone-200 bg-white p-8 text-center text-stone-500">
          Đang tải công thức...
        </p>
      ) : selected ? (
        <>
          <dl className="mt-5 grid gap-3 border border-stone-200 bg-white p-5 shadow-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs uppercase text-stone-500">Giá bán size M</dt>
              <dd className="mt-1 font-semibold">{formatMoney(selected.price)}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase text-stone-500">
                Số ly còn làm được
              </dt>
              <dd className="mt-1 font-semibold">
                {selected.availableCups === null
                  ? 'Chưa có công thức'
                  : `${selected.availableCups} ly`}
              </dd>
            </div>
            <div>
              <dt className="text-xs uppercase text-stone-500">Số dòng</dt>
              <dd className="mt-1 font-semibold">{selected.lines.length}</dd>
            </div>
          </dl>

          <form onSubmit={saveRecipe} className="mt-6">
            <div className="overflow-x-auto border border-stone-200 bg-white shadow-sm">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-stone-100 text-xs uppercase text-stone-600">
                  <tr>
                    <th className="px-4 py-3">Nguyên liệu</th>
                    <th className="px-4 py-3">Size M</th>
                    <th className="px-4 py-3">Size S</th>
                    <th className="px-4 py-3">Size L</th>
                    <th className="px-4 py-3">Tồn kho</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {draft.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-stone-500">
                        Món này chưa có công thức trong dữ liệu mẫu.
                      </td>
                    </tr>
                  )}
                  {draft.map((row) => {
                    const option = ingredients.find(
                      (item) => item.id === row.ingredientId,
                    );
                    const qty = Number(row.qtySizeM);
                    return (
                      <tr key={row.key}>
                        <td className="px-4 py-3">
                          {option ? `${option.name} (${option.unit})` : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <input
                            required
                            type="number"
                            min="0.001"
                            step="0.001"
                            value={row.qtySizeM}
                            onChange={(event) =>
                              updateRow(row.key, { qtySizeM: event.target.value })
                            }
                            className="w-28 border border-stone-300 px-3 py-2"
                          />
                          <span className="ml-2 text-xs text-stone-500">
                            {option?.unit ?? ''}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-stone-600">
                          {qty > 0
                            ? formatQty(qty * SIZE_FACTORS.S)
                            : '—'}
                        </td>
                        <td className="px-4 py-3 text-stone-600">
                          {qty > 0
                            ? formatQty(qty * SIZE_FACTORS.L)
                            : '—'}
                        </td>
                        <td className="px-4 py-3 text-stone-600">
                          {option
                            ? formatQty(
                                selected.lines.find(
                                  (line) => line.ingredientId === option.id,
                                )?.stockQty ?? 0,
                              )
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 bg-[#1b120d] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#33251d] disabled:opacity-60"
              >
                <Save size={16} /> {saving ? 'Đang lưu...' : 'Lưu công thức'}
              </button>
              <button
                type="button"
                onClick={resetDraft}
                className="inline-flex items-center gap-2 border border-stone-300 px-5 py-2.5 text-sm font-semibold hover:bg-stone-50"
              >
                <RotateCcw size={16} /> Huỷ thay đổi
              </button>
            </div>
          </form>

          <h2 className="mt-8 text-lg font-bold">Chi phí & lãi (theo công thức đã lưu)</h2>
          <div className="mt-3 overflow-x-auto border border-stone-200 bg-white shadow-sm">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-stone-100 text-xs uppercase text-stone-600">
                <tr>
                  <th className="px-4 py-3">Size</th>
                  <th className="px-4 py-3">Giá bán</th>
                  <th className="px-4 py-3">Giá vốn</th>
                  <th className="px-4 py-3">Lãi gộp</th>
                  <th className="px-4 py-3">Tỷ lệ lãi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {selected.cost.map((row) => (
                  <tr key={row.size}>
                    <td className="px-4 py-3 font-semibold">{row.size}</td>
                    <td className="px-4 py-3">{formatMoney(row.price)}</td>
                    <td className="px-4 py-3">{formatMoney(row.cogs)}</td>
                    <td className="px-4 py-3">{formatMoney(row.grossProfit)}</td>
                    <td className="px-4 py-3">{row.marginPercent}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="mt-6 border border-stone-200 bg-white p-8 text-center text-stone-500">
          Chưa có sản phẩm nào.
        </p>
      )}
    </section>
  );
}