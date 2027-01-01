export interface CatalogField {
  propertyCode: string;
  required: boolean;
  multiple: boolean;
  sortOrder: number;
  property: {
    code: string;
    name: string;
    kind: 'TEXT' | 'INTEGER' | 'DECIMAL' | 'BOOLEAN' | 'DATE' | 'OPTIONS';
    description: string | null;
    unitCode: string | null;
    unit: { code: string; name: string; symbol: string; description: string | null } | null;
    options: {
      code: string;
      name: string;
      sortOrder: number;
      extras: {
        type: 'TEXT' | 'COLOR' | 'IMAGE';
        sortOrder: number;
        textDisplay: 'TEXT' | 'ICON' | null;
        valueText: string | null;
        valueColor: string | null;
        imageSource: 's3' | 'external' | null;
        imagePath: string | null;
      }[];
    }[];
  };
  values: {
    valueText: string | null;
    valueInteger: string | null;
    valueDecimal: string | null;
    valueBoolean: boolean | null;
    valueDate: string | null;
    valueOptionCode: string | null;
  }[];
}
